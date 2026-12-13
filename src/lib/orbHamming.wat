;; Exact top-two Hamming distances for 32-byte ORB descriptors (WTA_K = 2).
;; Layout in one 64 KiB page: queries, references, then (index, d1, d2)
;; as three i32 values per query. The JS caller checks sizes before copying.
(module
  (memory (export "memory") 1 1)
  (func (export "nearest") (param $references i32) (param $output i32)
    (local $q i32) (local $r i32) (local $write i32)
    (local $a i64) (local $b i64) (local $c i64) (local $d i64)
    (local $best i32) (local $second i32) (local $winner i32) (local $dist i32)
    (local.set $write (local.get $output))
    (loop $queries
      (local.set $a (i64.load (local.get $q)))
      (local.set $b (i64.load offset=8 (local.get $q)))
      (local.set $c (i64.load offset=16 (local.get $q)))
      (local.set $d (i64.load offset=24 (local.get $q)))
      (local.set $best (i32.const 257))
      (local.set $second (i32.const 257))
      (local.set $r (local.get $references))
      (loop $candidates
        (local.set $dist
          (i32.wrap_i64
            (i64.add
              (i64.add
                (i64.popcnt (i64.xor (local.get $a) (i64.load (local.get $r))))
                (i64.popcnt (i64.xor (local.get $b) (i64.load offset=8 (local.get $r)))))
              (i64.add
                (i64.popcnt (i64.xor (local.get $c) (i64.load offset=16 (local.get $r))))
                (i64.popcnt (i64.xor (local.get $d) (i64.load offset=24 (local.get $r))))))))
        ;; Preserve the first index on ties. A second equal distance must
        ;; remain visible to the ratio test, including duplicate descriptors.
        (if (i32.lt_u (local.get $dist) (local.get $second))
          (then
            (if (i32.lt_u (local.get $dist) (local.get $best))
              (then
                (local.set $winner (local.get $r))
                (local.set $second (local.get $best))
                (local.set $best (local.get $dist)))
              (else (local.set $second (local.get $dist))))))
        (local.set $r (i32.add (local.get $r) (i32.const 32)))
        (br_if $candidates (i32.lt_u (local.get $r) (local.get $output))))
      (i32.store (local.get $write)
        (i32.shr_u (i32.sub (local.get $winner) (local.get $references)) (i32.const 5)))
      (i32.store offset=4 (local.get $write) (local.get $best))
      (i32.store offset=8 (local.get $write) (local.get $second))
      (local.set $write (i32.add (local.get $write) (i32.const 12)))
      (local.set $q (i32.add (local.get $q) (i32.const 32)))
      (br_if $queries (i32.lt_u (local.get $q) (local.get $references))))))
