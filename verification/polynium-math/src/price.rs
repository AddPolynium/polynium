//! Port of `src/libraries/PriceHelper.sol`.

use crate::constants::{BASIS_POINT_MAX, SCALE, SCALE_OFFSET};
use crate::error::Error;
use crate::i256::I256;
use crate::safecast::safe24;
use crate::u128x128::{log2, pow};
use crate::u256::U256;

/// `REAL_ID_SHIFT` = 2^23: the id of the bin whose price is exactly 1.
pub const REAL_ID_SHIFT: i64 = 1 << 23;

/// `PriceHelper.getBase(uint16 binStep)` = `SCALE + (binStep << 128) / 10_000`, i.e.
/// `1 + binStep / 10_000` in 128.128 fixed point, rounded down.
pub const fn get_base(bin_step: u16) -> U256 {
    // unchecked { return Constants.SCALE + (uint256(binStep) << Constants.SCALE_OFFSET) / Constants.BASIS_POINT_MAX; }
    let frac = U256::from_u64(bin_step as u64)
        .shl(SCALE_OFFSET as u32)
        .evm_div(U256::from_u128(BASIS_POINT_MAX));
    SCALE.wrapping_add(frac)
}

/// `PriceHelper.getExponent(uint24 id)` = `id - 2^23`. Precondition: `id < 2^24` (a `uint24`).
pub const fn get_exponent(id: u32) -> i64 {
    // unchecked { return int256(uint256(id)) - REAL_ID_SHIFT; }
    (id as i64) - REAL_ID_SHIFT
}

/// `PriceHelper.getPriceFromId(uint24 id, uint16 binStep)` = `getBase(binStep).pow(getExponent(id))`,
/// a 128.128 price. Precondition: `id < 2^24`.
pub const fn get_price_from_id(id: u32, bin_step: u16) -> Result<U256, Error> {
    let base = get_base(bin_step);
    let exponent = get_exponent(id);
    pow(base, I256::from_i64(exponent))
}

/// `PriceHelper.getIdFromPrice(uint256 price, uint16 binStep)`:
/// `uint24(2^23 + log2(price) / log2(base))`, the division truncating toward zero.
pub const fn get_id_from_price(price: U256, bin_step: u16) -> Result<u32, Error> {
    let base = get_base(bin_step);
    let log_price = match log2(price) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    let log_base = match log2(base) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    // checked int256 division: Panic(0x12) when binStep == 0 (log2(base) == 0)
    let real_id = match log_price.checked_div(log_base) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    // unchecked { id = uint256(REAL_ID_SHIFT + realId).safe24(); }
    safe24(I256::from_i64(REAL_ID_SHIFT).wrapping_add(real_id).0)
}
