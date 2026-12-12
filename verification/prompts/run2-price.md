Run 2: prices.

Prove P1, P2, P3, P4, P5, P6 and P7 from PROPERTIES.md exactly as stated, for `polynium-math/src/price.rs`
(`get_base`, `get_exponent`, `get_price_from_id`, `get_id_from_price`) and `polynium-math/src/u128x128.rs`
(`log2`, `pow`), with their dependencies `u256.rs`, `i256.rs`, `bitmath.rs`, `safecast.rs`, `constants.rs`.
Verify the dependencies too; do not assume them. Note that P4 and P6 use the narrower range R'(s), not
R(s). Our exhaustive evaluation found that both fail just outside R'(s) for bin steps 1 to 3, so the
range matters. `examples/scan.rs` is that evaluation and is reference only.
