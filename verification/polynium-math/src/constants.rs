//! Port of `src/libraries/Constants.sol`.

use crate::u256::U256;

/// `Constants.SCALE_OFFSET`
pub const SCALE_OFFSET: u8 = 128;
/// `Constants.SCALE` = 2^128, i.e. 1.0 in 128.128 fixed point.
pub const SCALE: U256 = U256([0, 0, 1, 0]);
/// `Constants.PRECISION` = 1e18
pub const PRECISION: u128 = 1_000_000_000_000_000_000;
/// `Constants.SQUARED_PRECISION` = 1e36
pub const SQUARED_PRECISION: u128 = 1_000_000_000_000_000_000_000_000_000_000_000_000;
/// `Constants.MAX_FEE` = 0.1e18 (10%)
pub const MAX_FEE: u128 = 100_000_000_000_000_000;
/// `Constants.MAX_PROTOCOL_SHARE` = 2,500 (25% of the fee)
pub const MAX_PROTOCOL_SHARE: u128 = 2_500;
/// `Constants.BASIS_POINT_MAX` = 10,000
pub const BASIS_POINT_MAX: u128 = 10_000;
/// `Constants.MAX_LIQUIDITY_PER_BIN` =
/// 65251743116719673010965625540244653191619923014385985379600384103134737
pub const MAX_LIQUIDITY_PER_BIN: U256 = U256([
    0x6d33_6ca2_a775_b611,
    0xca44_773d_d596_d31a,
    0xe0d0_f4e4_00fc_e79a,
    0x0000_0974_5258_e83d,
]);
