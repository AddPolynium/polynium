//! Port of `BitMath.mostSignificantBit` (`src/libraries/math/BitMath.sol`).

use crate::u256::U256;

/// `BitMath.mostSignificantBit(uint256) returns (uint8)`: index of the highest set bit, 0 for 0.
/// Same binary search as the Solidity assembly.
pub const fn most_significant_bit(x: U256) -> u8 {
    let mut x = x;
    let mut msb: u32 = 0;
    if x.gt(U256::from_u128(u128::MAX)) {
        x = x.shr(128);
        msb = 128;
    }
    if x.gt(U256::from_u64(0xffff_ffff_ffff_ffff)) {
        x = x.shr(64);
        msb += 64;
    }
    if x.gt(U256::from_u64(0xffff_ffff)) {
        x = x.shr(32);
        msb += 32;
    }
    if x.gt(U256::from_u64(0xffff)) {
        x = x.shr(16);
        msb += 16;
    }
    if x.gt(U256::from_u64(0xff)) {
        x = x.shr(8);
        msb += 8;
    }
    if x.gt(U256::from_u64(0xf)) {
        x = x.shr(4);
        msb += 4;
    }
    if x.gt(U256::from_u64(0x3)) {
        x = x.shr(2);
        msb += 2;
    }
    if x.gt(U256::from_u64(0x1)) {
        msb += 1;
    }
    msb as u8
}
