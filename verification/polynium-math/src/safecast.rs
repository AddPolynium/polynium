//! Port of the two `SafeCast` functions the bin math uses (`src/libraries/math/SafeCast.sol`).

use crate::error::Error;
use crate::u256::U256;

/// `SafeCast.safe24`: reverts with `SafeCast__Exceeds24Bits` when `x >= 2^24`.
pub const fn safe24(x: U256) -> Result<u32, Error> {
    if x.0[1] != 0 || x.0[2] != 0 || x.0[3] != 0 || x.0[0] > 0xff_ffff {
        return Err(Error::Exceeds24Bits);
    }
    Ok(x.0[0] as u32)
}

/// `SafeCast.safe128`: reverts with `SafeCast__Exceeds128Bits` when `x >= 2^128`.
pub const fn safe128(x: U256) -> Result<u128, Error> {
    if !x.fits_u128() {
        return Err(Error::Exceeds128Bits);
    }
    Ok(x.low_u128())
}
