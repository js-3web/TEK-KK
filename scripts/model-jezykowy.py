"""Przygotowanie modelu językowego dla anonimizatora.

Źródło: pl_core_news_md 3.8.0 (explosion/spacy-models, licencja GPL-3.0).
Skrypt przepisuje do jednego pliku tylko to, czego potrzebuje przeglądarka:
rozpoznawanie nazw własnych, części mowy i formy podstawowe wyrazów.
Wagi są zapisane w połowie precyzji (16 bitów), a wektory słów w 8 bitach.

Użycie (jednorazowo, na komputerze z Pythonem):
  pip install spacy
  pobierz i rozpakuj pl_core_news_md-3.8.0-py3-none-any.whl
  python scripts/model-jezykowy.py ŚCIEŻKA/pl_core_news_md-3.8.0 public/anonimizator/model/pl-md-3.8.0.bin
"""
import json
import re
import sys

import numpy as np
import spacy
from spacy.lang.norm_exceptions import BASE_NORMS
from spacy.symbols import IDS

nlp = spacy.load(sys.argv[1], exclude=["parser"])
sections, blobs, pos = {}, [], 0


def put(name, arr):
    global pos
    arr = np.ascontiguousarray(arr)
    raw = arr.tobytes()
    pad = (-pos) % 8
    blobs.append(b"\0" * pad + raw)
    pos += pad
    sections[name] = {"o": pos, "t": str(arr.dtype), "s": list(arr.shape)}
    pos += len(raw)


def f16(a):
    return np.asarray(a, dtype="float32").astype("float16")


def nodes(model, name):
    return [n for n in model.walk() if n.name == name]


V = np.asarray(nlp.vocab.vectors.data, dtype="float32")


def tok2vec(prefix, model):
    """Zagnieżdżenie cech wyrazu + 4 warstwy patrzące na sąsiednie wyrazy."""
    emb = sorted(nodes(model, "hashembed"), key=lambda n: n.attrs["column"])
    for i, e in enumerate(emb):
        put(f"{prefix}.e{i}", f16(e.get_param("E")))
    # wektory słów od razu przemnożone przez wagi: 300 liczb -> 96 liczb na słowo
    P = V @ np.asarray(nodes(model, "static_vectors")[0].get_param("W")).T
    scale = np.abs(P).max(axis=1) / 127
    scale[scale == 0] = 1
    put(f"{prefix}.v", np.round(P / scale[:, None]).astype("int8"))
    put(f"{prefix}.vs", scale.astype("float32"))
    for i, (m, ln) in enumerate(zip(nodes(model, "maxout"), nodes(model, "layernorm"))):
        put(f"{prefix}.w{i}", f16(m.get_param("W")))
        put(f"{prefix}.b{i}", np.asarray(m.get_param("b"), dtype="float32"))
        put(f"{prefix}.g{i}", np.asarray(ln.get_param("G"), dtype="float32"))
        put(f"{prefix}.n{i}", np.asarray(ln.get_param("b"), dtype="float32"))
    return [e.attrs["seed"] for e in emb]


seeds_t = tok2vec("t", nlp.get_pipe("tok2vec").model)
ner = nlp.get_pipe("ner")
seeds_n = tok2vec("n", ner.model.get_ref("tok2vec"))

morph, lem = nlp.get_pipe("morphologizer"), nlp.get_pipe("lemmatizer")
for key, pipe in (("pos", morph), ("lem", lem)):
    sm = nodes(pipe.model, "softmax")[0]
    put(key + ".W", f16(sm.get_param("W")))
    put(key + ".b", np.asarray(sm.get_param("b"), dtype="float32"))
put("propn", np.array([1 if "POS=PROPN" in x.split("|") else 0 for x in morph.labels], dtype="uint8"))

lin = [n for n in nodes(ner.model, "linear")]
proj = next(n for n in lin if n.get_param("W").shape == (64, 96))
upper = next(n for n in lin if n is not proj)
aff = nodes(ner.model, "precomputable_affine")[0]
for key, n in (("proj", proj), ("up", upper)):
    put(key + ".W", np.asarray(n.get_param("W"), dtype="float32"))
    put(key + ".b", np.asarray(n.get_param("b"), dtype="float32"))
for k in ("W", "b", "pad"):
    put("aff." + k, np.asarray(aff.get_param(k), dtype="float32"))

# słownik: skrót wyrazu -> numer wektora
k2r = [(k & 0xFFFFFFFF, r) for k, r in nlp.vocab.vectors.key2row.items() if r >= 0]
k2r.sort()
put("keys", np.array([k for k, _ in k2r], dtype="uint32"))
put("rows", np.array([r for _, r in k2r], dtype="uint16"))

# drzewa edycji: przepis, jak z odmiany zrobić formę podstawową
S = nlp.vocab.strings
trees = []
for t in lem.trees.to_json() if hasattr(lem.trees, "to_json") else [lem.trees[i] for i in range(len(lem.trees))]:
    if "orig" in t:
        trees.append([S[t["orig"]] if t["orig"] else "", S[t["subst"]] if t["subst"] else ""])
    else:
        n = lambda x: -1 if x == 0xFFFFFFFF else x
        trees.append([t["prefix_len"], t["suffix_len"], n(t["prefix_tree"]), n(t["suffix_tree"])])


def js_regex(p):
    """Wyrażenie regularne Pythona -> JavaScript (tryb Unicode)."""
    p = p.replace("(?u)", "")
    p = re.sub(r"\\U([0-9A-Fa-f]{8})", lambda m: "\\u{%X}" % int(m.group(1), 16), p)
    p = p.replace(r"\w", r"\p{L}\p{N}_") if "[\\w" in p else p
    return re.sub(r"""\\(["'!#&,:;<>=%_`~@ ])""", r"\1", p)


tk = nlp.tokenizer
header = {
    "zrodlo": "pl_core_news_md 3.8.0, explosion/spacy-models, GPL-3.0",
    "seeds": {"t": seeds_t, "n": seeds_n},
    "moves": [ner.moves.get_class_name(i) for i in range(ner.moves.n_moves)],
    "labels": list(lem.cfg["labels"]),
    "trees": trees,
    "symbols": {k: v for k, v in IDS.items() if k and v},
    "norms": BASE_NORMS,
    "special": {k: [[list(x.values())[0], x.get(67, x.get("NORM"))] for x in v] for k, v in tk.rules.items()},
    "prefix": js_regex(tk.prefix_search.__self__.pattern),
    "suffix": js_regex(tk.suffix_search.__self__.pattern),
    "infix": js_regex(tk.infix_finditer.__self__.pattern),
    "url": js_regex(tk.url_match.__self__.pattern),
    "sections": sections,
}
head = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode()
head += b" " * ((-(len(head) + 8)) % 8)
with open(sys.argv[2], "wb") as f:
    f.write(b"TKNER1\0\0"[:4] + len(head).to_bytes(4, "little") + head + b"".join(blobs))
print("Zapisano", round((8 + len(head) + pos) / 1e6, 1), "MB,", len(sections), "tablic,", len(trees), "drzew")
