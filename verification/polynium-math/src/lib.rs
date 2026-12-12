//! # polynium-math
//!
//! A Rust reference implementation of the pure bin math in Polynium's contracts, a fork of
//! Liquidity Book v2.2 (lfj-gg/joe-v2 at 067c6cc). Each function is a line-by-line port of the
//! Solidity library function named in its doc comment, with the same integer widths, the same
//! rounding direction and the same revert conditions (as [`Error`] values).
//!
//! Scope, stated plainly: this crate is what Aristotle verifies. It is checked against the real
//! Solidity libraries on recorded differential vectors (see `tests/vectors.rs`), which is evidence
//! that the two agree, not a proof that they agree on every input. A proof about this crate is not a
//! proof about the deployed contracts.
//!
//! Solidity types map as follows: `uint256`/`bytes32` -> [`U256`], `int256` -> [`I256`],
//! `uint128` -> `u128`, `uint24` -> `u32` (callers keep it below 2^24), `uint16` -> `u16`,
//! `uint8` -> `u8`.

#![cfg_attr(not(test), no_std)]
#![forbid(unsafe_code)]

pub mod bin;
pub mod bitmath;
pub mod constants;
pub mod error;
pub mod fee;
pub mod i256;
pub mod params;
pub mod price;
pub mod safecast;
pub mod u128x128;
pub mod u256;
pub mod u256x256;

pub use error::Error;
pub use i256::I256;
pub use u256::U256;
