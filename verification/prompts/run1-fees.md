Run 1 (first, small): fees.

Prove P9, P10, P11, P12 and P13 from PROPERTIES.md exactly as stated, for the functions in
`polynium-math/src/fee.rs` (`get_fee_amount_from`, `get_fee_amount`, `get_composition_fee`,
`get_protocol_fee_amount`, `verify_fee`, `verify_protocol_share`). They depend only on `u256.rs`
(`U256`: `from_u128`, `wrapping_mul`, `wrapping_add`, `wrapping_sub`, `evm_div`, `div_rem`,
`div_rem_wide`, `low_u128`) and `constants.rs`. Verify those dependencies too; do not assume them.
