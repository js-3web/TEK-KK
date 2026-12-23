;; Mnożenie macierzy przez wektor, po 8 liczb naraz (instrukcje SIMD procesora).
;; Skompilowana postać (kilkaset bajtów) jest wklejona w src/lib/anon/nlp.ts jako MUL.
;; Kompilacja: npx -y -p wabt wat2wasm scripts/mnozenie.wat --output=- | base64 -w0
(module
  (memory (export "mem") 1)
  (func (export "mul") (param $w i32) (param $x i32) (param $rows i32) (param $n i32) (param $o i32)
    (local $e i32) (local $p i32) (local $a v128) (local $b v128)
    (local.set $e (i32.add (local.get $x) (i32.shl (local.get $n) (i32.const 2))))
    (loop $row
      (local.set $a (v128.const f32x4 0 0 0 0))
      (local.set $b (v128.const f32x4 0 0 0 0))
      (local.set $p (local.get $x))
      (loop $col
        (local.set $a (f32x4.add (local.get $a) (f32x4.mul (v128.load (local.get $w)) (v128.load (local.get $p)))))
        (local.set $b (f32x4.add (local.get $b) (f32x4.mul (v128.load offset=16 (local.get $w)) (v128.load offset=16 (local.get $p)))))
        (local.set $w (i32.add (local.get $w) (i32.const 32)))
        (local.set $p (i32.add (local.get $p) (i32.const 32)))
        (br_if $col (i32.lt_u (local.get $p) (local.get $e))))
      (local.set $a (f32x4.add (local.get $a) (local.get $b)))
      (f32.store (local.get $o)
        (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a)) (f32x4.extract_lane 1 (local.get $a)))
                 (f32.add (f32x4.extract_lane 2 (local.get $a)) (f32x4.extract_lane 3 (local.get $a)))))
      (local.set $o (i32.add (local.get $o) (i32.const 4)))
      (local.set $rows (i32.sub (local.get $rows) (i32.const 1)))
      (br_if $row (local.get $rows)))))
