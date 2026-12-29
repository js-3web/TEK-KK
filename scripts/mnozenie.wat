;; Mnożenie macierzy przez wektor (instrukcje SIMD procesora: 4 liczby naraz).
;; Liczymy po cztery wiersze jednocześnie: procesor potrafi zacząć następne mnożenie, zanim skończy poprzednie,
;; więc przy jednym wierszu przez większość czasu czekał na wynik dodawania.
;; Skompilowana postać (kilkaset bajtów) jest wklejona w src/lib/anon/nlp.ts jako MUL.
;; Kompilacja: npx -y -p wabt wat2wasm scripts/mnozenie.wat --output=- | base64 -w0
(module
  (memory (export "mem") 1)
  (func $sum (param $a v128) (result f32)
    (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a)) (f32x4.extract_lane 1 (local.get $a)))
             (f32.add (f32x4.extract_lane 2 (local.get $a)) (f32x4.extract_lane 3 (local.get $a)))))
  ;; w: macierz, x: wektor, rows: ile wierszy, n: długość wiersza (wielokrotność 8), o: gdzie zapisać wynik
  (func (export "mul") (param $w0 i32) (param $x i32) (param $rows i32) (param $n i32) (param $o i32)
    (local $e i32) (local $p i32) (local $s i32) (local $w1 i32) (local $w2 i32) (local $w3 i32) (local $u v128) (local $v v128)
    (local $a0 v128) (local $b0 v128) (local $a1 v128) (local $b1 v128) (local $a2 v128) (local $b2 v128) (local $a3 v128) (local $b3 v128)
    (local.set $s (i32.shl (local.get $n) (i32.const 2)))
    (local.set $e (i32.add (local.get $x) (local.get $s)))
    (block $one
      (loop $four
        (br_if $one (i32.lt_u (local.get $rows) (i32.const 4)))
        (local.set $w1 (i32.add (local.get $w0) (local.get $s)))
        (local.set $w2 (i32.add (local.get $w1) (local.get $s)))
        (local.set $w3 (i32.add (local.get $w2) (local.get $s)))
        (local.set $a0 (v128.const f32x4 0 0 0 0)) (local.set $b0 (v128.const f32x4 0 0 0 0))
        (local.set $a1 (v128.const f32x4 0 0 0 0)) (local.set $b1 (v128.const f32x4 0 0 0 0))
        (local.set $a2 (v128.const f32x4 0 0 0 0)) (local.set $b2 (v128.const f32x4 0 0 0 0))
        (local.set $a3 (v128.const f32x4 0 0 0 0)) (local.set $b3 (v128.const f32x4 0 0 0 0))
        (local.set $p (local.get $x))
        (loop $col
          (local.set $u (v128.load (local.get $p)))
          (local.set $v (v128.load offset=16 (local.get $p)))
          (local.set $a0 (f32x4.add (local.get $a0) (f32x4.mul (v128.load (local.get $w0)) (local.get $u))))
          (local.set $b0 (f32x4.add (local.get $b0) (f32x4.mul (v128.load offset=16 (local.get $w0)) (local.get $v))))
          (local.set $w0 (i32.add (local.get $w0) (i32.const 32)))
          (local.set $a1 (f32x4.add (local.get $a1) (f32x4.mul (v128.load (local.get $w1)) (local.get $u))))
          (local.set $b1 (f32x4.add (local.get $b1) (f32x4.mul (v128.load offset=16 (local.get $w1)) (local.get $v))))
          (local.set $w1 (i32.add (local.get $w1) (i32.const 32)))
          (local.set $a2 (f32x4.add (local.get $a2) (f32x4.mul (v128.load (local.get $w2)) (local.get $u))))
          (local.set $b2 (f32x4.add (local.get $b2) (f32x4.mul (v128.load offset=16 (local.get $w2)) (local.get $v))))
          (local.set $w2 (i32.add (local.get $w2) (i32.const 32)))
          (local.set $a3 (f32x4.add (local.get $a3) (f32x4.mul (v128.load (local.get $w3)) (local.get $u))))
          (local.set $b3 (f32x4.add (local.get $b3) (f32x4.mul (v128.load offset=16 (local.get $w3)) (local.get $v))))
          (local.set $w3 (i32.add (local.get $w3) (i32.const 32)))
          (local.set $p (i32.add (local.get $p) (i32.const 32)))
          (br_if $col (i32.lt_u (local.get $p) (local.get $e))))
        (f32.store offset=0 (local.get $o) (call $sum (f32x4.add (local.get $a0) (local.get $b0))))
        (f32.store offset=4 (local.get $o) (call $sum (f32x4.add (local.get $a1) (local.get $b1))))
        (f32.store offset=8 (local.get $o) (call $sum (f32x4.add (local.get $a2) (local.get $b2))))
        (f32.store offset=12 (local.get $o) (call $sum (f32x4.add (local.get $a3) (local.get $b3))))
        (local.set $w0 (local.get $w3))
        (local.set $o (i32.add (local.get $o) (i32.const 16)))
        (local.set $rows (i32.sub (local.get $rows) (i32.const 4)))
        (br $four)))
    (block $end
      (loop $row
        (br_if $end (i32.eqz (local.get $rows)))
        (local.set $a0 (v128.const f32x4 0 0 0 0)) (local.set $b0 (v128.const f32x4 0 0 0 0))
        (local.set $p (local.get $x))
        (loop $col
          (local.set $a0 (f32x4.add (local.get $a0) (f32x4.mul (v128.load (local.get $w0)) (v128.load (local.get $p)))))
          (local.set $b0 (f32x4.add (local.get $b0) (f32x4.mul (v128.load offset=16 (local.get $w0)) (v128.load offset=16 (local.get $p)))))
          (local.set $w0 (i32.add (local.get $w0) (i32.const 32)))
          (local.set $p (i32.add (local.get $p) (i32.const 32)))
          (br_if $col (i32.lt_u (local.get $p) (local.get $e))))
        (f32.store (local.get $o) (call $sum (f32x4.add (local.get $a0) (local.get $b0))))
        (local.set $o (i32.add (local.get $o) (i32.const 4)))
        (local.set $rows (i32.sub (local.get $rows) (i32.const 1)))
        (br $row)))))
