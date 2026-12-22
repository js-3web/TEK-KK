// Funkcja serwerowa „konta": zakładanie i blokowanie kont użytkowników.
// Działa na serwerze, bo wymaga klucza administratora bazy. Tego klucza nigdy
// nie wolno umieścić w aplikacji w przeglądarce, każdy mógłby go podejrzeć.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (error: string, status = 400) => reply({ error }, status);

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const cleanEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();
const passwordProblem = (p: unknown) => (String(p ?? "").length < 10 ? "Hasło musi mieć co najmniej 10 znaków" : null);

async function createUser(email: string, password: string, profile: Record<string, unknown>) {
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const taken = /already|registered|exists/i.test(error.message);
    return { error: taken ? "Konto z tym adresem już istnieje" : error.message };
  }
  const { error: e2 } = await db.from("profiles").insert({ id: data.user.id, email, ...profile });
  if (e2) {
    await db.auth.admin.deleteUser(data.user.id);
    return { error: e2.message };
  }
  return { id: data.user.id };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("Dozwolone tylko POST", 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("Niepoprawne dane"); }
  const action = body.action;

  // --- bez logowania: pierwsze uruchomienie ---
  if (action === "stan") {
    const { count } = await db.from("profiles").select("id", { count: "exact", head: true }).eq("is_admin", true);
    return reply({ ready: (count ?? 0) > 0 });
  }
  if (action === "pierwszy_admin") {
    const { data: ok } = await db.rpc("srv_check_setup", { p_code: String(body.code ?? "") });
    if (!ok) return fail("Kod startowy jest niepoprawny albo został już użyty", 403);
    const bad = passwordProblem(body.password);
    if (bad) return fail(bad);
    const email = cleanEmail(body.email);
    const name = String(body.full_name ?? "").trim();
    if (!email || !name) return fail("Podaj imię, nazwisko i e-mail");
    const res = await createUser(email, String(body.password), {
      full_name: name, position: "Kierownik kontraktu", is_admin: true, team_access: 2, must_change_password: false,
    });
    if (res.error) return fail(res.error);
    await db.rpc("srv_finish_setup");
    return reply(res);
  }

  // --- reszta tylko dla zalogowanego administratora ---
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return fail("Zaloguj się ponownie", 401);
  const { data: me } = await db.from("profiles").select("is_admin,active").eq("id", who.user.id).maybeSingle();
  if (!me?.is_admin || !me.active) return fail("Tylko administrator może zarządzać kontami", 403);

  if (action === "utworz") {
    const bad = passwordProblem(body.password);
    if (bad) return fail(bad);
    const email = cleanEmail(body.email);
    const name = String(body.full_name ?? "").trim();
    if (!email || !name) return fail("Podaj imię, nazwisko i e-mail");
    const res = await createUser(email, String(body.password), {
      full_name: name, position: body.position ? String(body.position) : null,
      team_access: [0, 1, 2].includes(Number(body.team_access)) ? Number(body.team_access) : 0,
    });
    return res.error ? fail(res.error) : reply(res);
  }

  const id = String(body.user_id ?? "");
  if (!id) return fail("Brak użytkownika");
  if (action === "haslo") {
    const bad = passwordProblem(body.password);
    if (bad) return fail(bad);
    const { error } = await db.auth.admin.updateUserById(id, { password: String(body.password) });
    if (error) return fail(error.message);
    await db.from("profiles").update({ must_change_password: true }).eq("id", id);
    return reply({ ok: true });
  }
  if (action === "aktywnosc") {
    if (id === who.user.id) return fail("Nie możesz zablokować własnego konta");
    const active = body.active === true;
    const { error } = await db.from("profiles").update({ active }).eq("id", id);
    if (error) return fail(error.message);
    await db.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
    return reply({ ok: true });
  }
  return fail("Nieznana czynność");
});
