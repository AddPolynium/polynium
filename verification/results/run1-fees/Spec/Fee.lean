module

public import Spec.Rust
public import SepLogic.Public
public import SepLogic.Pure
public import Mathlib.Algebra.Order.Floor.Defs
public import Mathlib.Data.Rat.Floor

/-!
# Public contracts for `polynium_math::fee`

Contracts for the fee helpers in `polynium-math/src/fee.rs`:
`get_fee_amount_from`, `get_fee_amount`, `get_composition_fee` and
`get_protocol_fee_amount`. Every argument is a `u128` passed by value, and
every function returns `Result<u128, Error>`.

All arithmetic below is exact arithmetic on natural numbers (no `u128`
truncation); fees are 1e18-scaled (1e18 = 100%).
-/

@[expose] public section

namespace Spec
open Iris Iris.BI Rust2Lean.Public

namespace Fee

/-- `Constants::PRECISION` = 10^18, i.e. a fee of 100%. -/
def PRECISION : Nat := 10 ^ 18

/-- `Constants::SQUARED_PRECISION` = 10^36. -/
def SQUARED_PRECISION : Nat := 10 ^ 36

/-- `Constants::MAX_FEE` = 10^17, i.e. a fee of 10%. -/
def MAX_FEE : Nat := 10 ^ 17

/-- `Constants::MAX_PROTOCOL_SHARE` = 2_500 basis points (25% of the fee). -/
def MAX_PROTOCOL_SHARE : Nat := 2500

/-- `Constants::BASIS_POINT_MAX` = 10_000 basis points (100%). -/
def BASIS_POINT_MAX : Nat := 10000

/-- `2^128`: every `u128` value is below it. -/
def U128_BOUND : Nat := 2 ^ 128

/--
The mathematical ceiling `⌈n / d⌉` of the exact rational quotient
`n / d` (for `d = 0` the quotient is `0`).
-/
def ceilDiv (n d : Nat) : Nat := ⌈((n : ℚ) / (d : ℚ))⌉₊

/--
The mathematical floor `⌊n / d⌋` of the exact rational quotient
`n / d` (for `d = 0` the quotient is `0`).
-/
def floorDiv (n d : Nat) : Nat := ⌊((n : ℚ) / (d : ℚ))⌋₊

/-- The exact fee contained in `amount_with_fees` at fee rate `total_fee`:
`⌈amount_with_fees * total_fee / 10^18⌉` (formula of P10). -/
def feeAmountFrom (amount_with_fees total_fee : Nat) : Nat :=
  ceilDiv (amount_with_fees * total_fee) PRECISION

/-- The exact fee to add on top of `amount` at fee rate `total_fee`:
`⌈amount * total_fee / (10^18 - total_fee)⌉` (formula of P11). Only
used with `total_fee ≤ MAX_FEE`, so the subtraction does not saturate. -/
def feeAmount (amount total_fee : Nat) : Nat :=
  ceilDiv (amount * total_fee) (PRECISION - total_fee)

/-- The exact composition fee:
`⌊amount_with_fees * total_fee * (total_fee + 10^18) / 10^36⌋`
(formula of P12). -/
def compositionFee (amount_with_fees total_fee : Nat) : Nat :=
  floorDiv (amount_with_fees * total_fee * (total_fee + PRECISION))
    SQUARED_PRECISION

/-- The exact protocol part of a fee:
`⌊fee_amount * protocol_share / 10_000⌋` (formula of P13). -/
def protocolFeeAmount (fee_amount protocol_share : Nat) : Nat :=
  floorDiv (fee_amount * protocol_share) BASIS_POINT_MAX

/-- The Rust type `u128`: an unsigned integer 16 bytes wide. -/
def u128Ty {PROP : Type} [BI PROP] (S : Vocab PROP) : S.Ty :=
  S.intTy false 16

/-- A `u128` argument with value `n`, passed by value. -/
def u128Arg {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) :
    S.Value × S.Ty :=
  (S.intVal (n : Int), u128Ty S)

/-- The Rust value `Ok(n)` of type `Result<u128, Error>`: variant `Ok`
(discriminant 0) with its single field, the integer `n`. -/
def okVal {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) : S.Value :=
  S.variantVal 0 (S.tupleVal [S.intVal (n : Int)])

/-- The fieldless `Error` value with Rust discriminant `d`.
`Error::FeeTooLarge` has discriminant 4 and
`Error::ProtocolShareTooLarge` has discriminant 5 (implicit
discriminants in declaration order, starting at 0). -/
def errorVal {PROP : Type} [BI PROP] (S : Vocab PROP) (d : Int) : S.Value :=
  S.variantVal d S.unitVal

/-- Rust discriminant of `Error::FeeTooLarge`. -/
def FEE_TOO_LARGE : Int := 4

/-- Rust discriminant of `Error::ProtocolShareTooLarge`. -/
def PROTOCOL_SHARE_TOO_LARGE : Int := 5

/-- The Rust value `Err(e)` of type `Result<u128, Error>`: variant `Err`
(discriminant 1) with its single field, the `Error` value with
discriminant `d`. -/
def errVal {PROP : Type} [BI PROP] (S : Vocab PROP) (d : Int) : S.Value :=
  S.variantVal 1 (S.tupleVal [errorVal S d])

/--
Shared shape of the fee-cap contract (P9) for one of the three fee
functions `fn_` with exact formula `formula`: for any `u128` arguments,
the call does not unwind; on normal return it is `Err(FeeTooLarge)`
exactly when `total_fee > MAX_FEE`, and otherwise `Ok` of the exact
formula, which fits in a `u128`.
-/
def feeCapContract {PROP : Type} [BI PROP] (S : Vocab PROP) (fn_ : RustFn)
    (formula : Nat → Nat → Nat) : Prop :=
  -- For any first argument a and fee rate total_fee,
  ∀ (a total_fee : Nat),
    -- PRECONDITIONS
    -- if a is a valid u128,
    a < U128_BOUND →
    -- and total_fee is a valid u128,
    total_fee < U128_BOUND →
      -- then fn_(a, total_fee), needing no resources, does
      -- not unwind; on normal return with value v,
      ⊢ S.call fn_ [u128Arg S a, u128Arg S total_fee]
        (S.returns fun v => iprop(
          -- POSTCONDITIONS
          -- if total_fee > MAX_FEE, v is Err(FeeTooLarge);
          ⌊MAX_FEE < total_fee → v = errVal S FEE_TOO_LARGE⌋ ∗
          -- if total_fee ≤ MAX_FEE, v is Ok of the exact
          -- formula value;
          ⌊total_fee ≤ MAX_FEE → v = okVal S (formula a total_fee)⌋ ∗
          -- and if total_fee ≤ MAX_FEE, that exact formula
          -- value is below 2^128 (no u128 truncation).
          ⌊total_fee ≤ MAX_FEE → formula a total_fee < U128_BOUND⌋))

end Fee

open Fee

/--
P9 (fee cap enforced). For each of `get_fee_amount_from`,
`get_fee_amount` and `get_composition_fee`, and any `u128` arguments
`(a, total_fee)`: the call never unwinds; on normal return the result
is `Err(Error::FeeTooLarge)` if and only if `total_fee > MAX_FEE`, and
otherwise `Ok(v)` with `v` the exact formula of P10, P11 or P12
respectively, which fits in a `u128`.
-/
def P9_fee_cap : Property := fun S =>
  -- get_fee_amount_from(amount_with_fees, total_fee) satisfies
  -- the fee-cap contract with v = ⌈a * f / 10^18⌉,
  feeCapContract S Mir.Fn.«polynium_math::fee::get_fee_amount_from»
    feeAmountFrom ∧
  -- get_fee_amount(amount, total_fee) satisfies it with
  -- v = ⌈a * f / (10^18 - f)⌉,
  feeCapContract S Mir.Fn.«polynium_math::fee::get_fee_amount»
    feeAmount ∧
  -- and get_composition_fee(amount_with_fees, total_fee)
  -- satisfies it with v = ⌊a * f * (f + 10^18) / 10^36⌋.
  feeCapContract S Mir.Fn.«polynium_math::fee::get_composition_fee»
    compositionFee

/--
P10 (fee never exceeds 10%, rounded up). For any `u128`
`amount_with_fees` and `total_fee ≤ MAX_FEE`,
`get_fee_amount_from(amount_with_fees, total_fee)` does not unwind and,
on return, is `Ok(v)` with `v = ⌈amount_with_fees * total_fee / 10^18⌉`,
`v ≤ ⌈amount_with_fees / 10⌉` and `⌈amount_with_fees / 10⌉ ≤
amount_with_fees`.
-/
def P10_fee_amount_from : Property := fun S =>
  -- For any amount_with_fees and total_fee,
  ∀ (amount_with_fees total_fee : Nat),
    -- PRECONDITIONS
    -- if amount_with_fees is a valid u128,
    amount_with_fees < U128_BOUND →
    -- and total_fee is at most MAX_FEE = 10^17 (hence a
    -- valid u128),
    total_fee ≤ MAX_FEE →
      -- then get_fee_amount_from(amount_with_fees, total_fee),
      -- needing no resources, does not unwind; on normal
      -- return with value r,
      ⊢ S.call Mir.Fn.«polynium_math::fee::get_fee_amount_from»
          [u128Arg S amount_with_fees, u128Arg S total_fee]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- there is an integer v such that
          ∃ v : Nat,
            -- the result r is Ok(v),
            ⌊r = okVal S v⌋ ∗
            -- v = ⌈amount_with_fees * total_fee / 10^18⌉
            -- exactly,
            ⌊v = ceilDiv (amount_with_fees * total_fee) PRECISION⌋ ∗
            -- v is at most ⌈amount_with_fees / 10⌉,
            ⌊v ≤ ceilDiv amount_with_fees 10⌋ ∗
            -- and ⌈amount_with_fees / 10⌉ is at most
            -- amount_with_fees.
            ⌊ceilDiv amount_with_fees 10 ≤ amount_with_fees⌋))

/--
P11 (fee on top is exact). For any `u128` `amount` and
`total_fee ≤ MAX_FEE`, `get_fee_amount(amount, total_fee)` does not
unwind and, on return, is `Ok(v)` with
`v = ⌈amount * total_fee / (10^18 - total_fee)⌉`, and `v < 2^128`.
-/
def P11_fee_amount : Property := fun S =>
  -- For any amount and total_fee,
  ∀ (amount total_fee : Nat),
    -- PRECONDITIONS
    -- if amount is a valid u128,
    amount < U128_BOUND →
    -- and total_fee is at most MAX_FEE = 10^17 (hence a
    -- valid u128),
    total_fee ≤ MAX_FEE →
      -- then get_fee_amount(amount, total_fee), needing no
      -- resources, does not unwind; on normal return with
      -- value r,
      ⊢ S.call Mir.Fn.«polynium_math::fee::get_fee_amount»
          [u128Arg S amount, u128Arg S total_fee]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- there is an integer v such that
          ∃ v : Nat,
            -- the result r is Ok(v),
            ⌊r = okVal S v⌋ ∗
            -- v = ⌈amount * total_fee / (10^18 - total_fee)⌉
            -- exactly,
            ⌊v = ceilDiv (amount * total_fee) (PRECISION - total_fee)⌋ ∗
            -- and v fits in a u128.
            ⌊v < U128_BOUND⌋))

/--
P12 (composition fee bound). For any `u128` `amount_with_fees` and
`total_fee ≤ MAX_FEE`, `get_composition_fee(amount_with_fees, total_fee)`
does not unwind and, on return, is `Ok(v)` with
`v = ⌊amount_with_fees * total_fee * (total_fee + 10^18) / 10^36⌋`, and
`v ≤ ⌊11 * amount_with_fees / 100⌋`.
-/
def P12_composition_fee : Property := fun S =>
  -- For any amount_with_fees and total_fee,
  ∀ (amount_with_fees total_fee : Nat),
    -- PRECONDITIONS
    -- if amount_with_fees is a valid u128,
    amount_with_fees < U128_BOUND →
    -- and total_fee is at most MAX_FEE = 10^17 (hence a
    -- valid u128),
    total_fee ≤ MAX_FEE →
      -- then get_composition_fee(amount_with_fees, total_fee),
      -- needing no resources, does not unwind; on normal
      -- return with value r,
      ⊢ S.call Mir.Fn.«polynium_math::fee::get_composition_fee»
          [u128Arg S amount_with_fees, u128Arg S total_fee]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- there is an integer v such that
          ∃ v : Nat,
            -- the result r is Ok(v),
            ⌊r = okVal S v⌋ ∗
            -- v = ⌊amount_with_fees * total_fee
            --       * (total_fee + 10^18) / 10^36⌋ exactly,
            ⌊v = floorDiv
                (amount_with_fees * total_fee * (total_fee + PRECISION))
                SQUARED_PRECISION⌋ ∗
            -- and v is at most ⌊11 * amount_with_fees / 100⌋.
            ⌊v ≤ floorDiv (11 * amount_with_fees) 100⌋))

/--
P13 (protocol fee below the fee). For any `u128` `fee_amount` and
`protocol_share`, `get_protocol_fee_amount(fee_amount, protocol_share)`
never unwinds; on return it is `Err(Error::ProtocolShareTooLarge)` if
and only if `protocol_share > 2_500`, and otherwise `Ok(v)` with
`v = ⌊fee_amount * protocol_share / 10_000⌋`, `v ≤ ⌊fee_amount / 4⌋`
and `⌊fee_amount / 4⌋ ≤ fee_amount`.
-/
def P13_protocol_fee : Property := fun S =>
  -- For any fee_amount and protocol_share,
  ∀ (fee_amount protocol_share : Nat),
    -- PRECONDITIONS
    -- if fee_amount is a valid u128,
    fee_amount < U128_BOUND →
    -- and protocol_share is a valid u128,
    protocol_share < U128_BOUND →
      -- then get_protocol_fee_amount(fee_amount,
      -- protocol_share), needing no resources, does not
      -- unwind; on normal return with value r,
      ⊢ S.call Mir.Fn.«polynium_math::fee::get_protocol_fee_amount»
          [u128Arg S fee_amount, u128Arg S protocol_share]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- if protocol_share > 2_500, r is
          -- Err(ProtocolShareTooLarge);
          ⌊MAX_PROTOCOL_SHARE < protocol_share →
            r = errVal S PROTOCOL_SHARE_TOO_LARGE⌋ ∗
          -- if protocol_share ≤ 2_500, r is Ok(v) with
          -- v = ⌊fee_amount * protocol_share / 10_000⌋;
          ⌊protocol_share ≤ MAX_PROTOCOL_SHARE →
            r = okVal S (protocolFeeAmount fee_amount protocol_share)⌋ ∗
          -- if protocol_share ≤ 2_500, that v is at most
          -- ⌊fee_amount / 4⌋;
          ⌊protocol_share ≤ MAX_PROTOCOL_SHARE →
            protocolFeeAmount fee_amount protocol_share ≤
              floorDiv fee_amount 4⌋ ∗
          -- and ⌊fee_amount / 4⌋ is at most fee_amount.
          ⌊floorDiv fee_amount 4 ≤ fee_amount⌋))

end Spec
