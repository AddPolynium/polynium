module

public import Spec.Rust
public import SepLogic.Public
public import SepLogic.Pure

/-!
# Public contracts for `polynium_math::price` and `polynium_math::u128x128`

Contracts P1–P7 for the bin-price helpers in `polynium-math/src/price.rs`
(`get_base`, `get_exponent`, `get_price_from_id`, `get_id_from_price`)
and the fixed-point primitives `log2` and `pow` in
`polynium-math/src/u128x128.rs`.

Rust values, as the contracts write them:

- A `U256` is `struct U256(pub [u64; 4])`: one field, an array of four
  `u64` limbs, least significant first. The `U256` holding the natural
  number `n < 2^256` has limb `i` equal to `⌊n / 2^(64 i)⌋ mod 2^64`.
- An `I256` is `struct I256(pub U256)`: one field, the `U256` of its
  two's complement bits. The `I256` holding the integer
  `-2^255 ≤ y < 2^255` holds the bits `y mod 2^256`.
- `Result<T, Error>` is `Ok(t)` (discriminant 0) with one field, or
  `Err(e)` (discriminant 1) with one field. `Error` is a fieldless enum
  whose discriminants follow declaration order in `error.rs`, from 0.
- `u16`, `u32` and `i64` values are plain integers.

All arithmetic below is exact arithmetic on `Nat` and `Int`; `/` on
`Nat` is the floor of the exact quotient, and `|id - 2^23|` is
`Int.natAbs (id - 2^23)`. Every contract is a partial-correctness
contract: the call does not unwind (no panic, including no
overflow-check panic), and if it returns, the returned value is as
stated. That the call returns at all is not claimed here.
-/

@[expose] public section

namespace Spec
open Iris Iris.BI Rust2Lean.Public

namespace Price

/-- `Constants::SCALE` = 2^128, the price 1.0 in 128.128 fixed point. -/
def SCALE : Nat := 2 ^ 128

/-- `Constants::BASIS_POINT_MAX` = 10_000 (a bin step is in basis
points). -/
def BASIS_POINT_MAX : Nat := 10000

/-- `REAL_ID_SHIFT` = 2^23, the id `C` of the bin whose price is
exactly 1.0. -/
def REAL_ID_SHIFT : Nat := 2 ^ 23

/-- `2^24`: callers keep bin ids below it (Solidity `uint24`). -/
def ID_BOUND : Nat := 2 ^ 24

/-- `2^16`: every `u16` value is below it. -/
def U16_BOUND : Nat := 2 ^ 16

/-- `2^256`: every `U256` value is below it. -/
def U256_BOUND : Nat := 2 ^ 256

/-- `2^255`: an `I256` lies in `[-2^255, 2^255)`. -/
def I256_HALF : Nat := 2 ^ 255

/-- `2^20`: `pow(x, y)` can only succeed when `|y| < 2^20`. -/
def POW_EXPONENT_LIMIT : Nat := 2 ^ 20

/-- The exact base of bin step `s`:
`2^128 + ⌊s * 2^128 / 10_000⌋` (formula of P1). -/
def base (s : Nat) : Nat := SCALE + s * SCALE / BASIS_POINT_MAX

/-- The bin steps of the pool presets: `s` in `1..=200`. -/
def ValidBinStep (s : Nat) : Prop := 1 ≤ s ∧ s ≤ 200

/-- `id ∈ R(s)`, the valid range of bin step `s`:
`|id - 2^23| ≤ ⌊800_000 / s⌋`. -/
def InValidRange (s id : Nat) : Prop :=
  Int.natAbs ((id : Int) - (REAL_ID_SHIFT : Int)) ≤ 800000 / s

/-- `id ∈ R'(s)`, the narrower range of bin step `s`:
`|id - 2^23| ≤ ⌊780_000 / s⌋`. -/
def InNarrowRange (s id : Nat) : Prop :=
  Int.natAbs ((id : Int) - (REAL_ID_SHIFT : Int)) ≤ 780000 / s

/-- Limb `i` (64 bits, least significant first) of the natural number
`n`: `⌊n / 2^(64 i)⌋ mod 2^64`. -/
def limb (n i : Nat) : Int := ((n / 2 ^ (64 * i)) % 2 ^ 64 : Nat)

/-- The Rust value `U256([l0, l1, l2, l3])` holding `n` (meaningful for
`n < 2^256`): a struct with one field, the array of the four limbs of
`n`, least significant first. -/
def u256Val {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) : S.Value :=
  S.tupleVal [S.tupleVal [S.intVal (limb n 0), S.intVal (limb n 1),
    S.intVal (limb n 2), S.intVal (limb n 3)]]

/-- The Rust value `I256(bits)` holding the integer `y` (meaningful for
`-2^255 ≤ y < 2^255`): a struct with one field, the `U256` of the two's
complement bits `y mod 2^256`. -/
def i256Val {PROP : Type} [BI PROP] (S : Vocab PROP) (y : Int) : S.Value :=
  S.tupleVal [u256Val S (y % (2 ^ 256 : Int)).toNat]

/-- The Rust type `u16`: an unsigned integer 2 bytes wide. -/
def u16Ty {PROP : Type} [BI PROP] (S : Vocab PROP) : S.Ty := S.intTy false 2

/-- The Rust type `u32`: an unsigned integer 4 bytes wide. -/
def u32Ty {PROP : Type} [BI PROP] (S : Vocab PROP) : S.Ty := S.intTy false 4

/-- A `u16` argument with value `n`, passed by value. -/
def u16Arg {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) :
    S.Value × S.Ty :=
  (S.intVal (n : Int), u16Ty S)

/-- A `u32` argument with value `n`, passed by value. -/
def u32Arg {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) :
    S.Value × S.Ty :=
  (S.intVal (n : Int), u32Ty S)

/-- A `U256` argument holding `n`, passed by value as argument `i` of
`fn_`, at that parameter's type (`U256`). -/
def u256Arg {PROP : Type} [BI PROP] (S : Vocab PROP) (fn_ : RustFn) (i : Nat)
    (n : Nat) : S.Value × S.Ty :=
  (u256Val S n, S.argTy fn_ i)

/-- An `I256` argument holding `y`, passed by value as argument `i` of
`fn_`, at that parameter's type (`I256`). -/
def i256Arg {PROP : Type} [BI PROP] (S : Vocab PROP) (fn_ : RustFn) (i : Nat)
    (y : Int) : S.Value × S.Ty :=
  (i256Val S y, S.argTy fn_ i)

/-- The Rust value `Ok(p)` of type `Result<U256, Error>`: variant `Ok`
(discriminant 0) with its single field, the `U256` holding `p`. -/
def okU256Val {PROP : Type} [BI PROP] (S : Vocab PROP) (p : Nat) : S.Value :=
  S.variantVal 0 (S.tupleVal [u256Val S p])

/-- The Rust value `Ok(n)` of type `Result<u32, Error>`: variant `Ok`
(discriminant 0) with its single field, the integer `n`. -/
def okU32Val {PROP : Type} [BI PROP] (S : Vocab PROP) (n : Nat) : S.Value :=
  S.variantVal 0 (S.tupleVal [S.intVal (n : Int)])

/-- The Rust value `Ok(y)` of type `Result<I256, Error>`: variant `Ok`
(discriminant 0) with its single field, the `I256` holding `y`. -/
def okI256Val {PROP : Type} [BI PROP] (S : Vocab PROP) (y : Int) : S.Value :=
  S.variantVal 0 (S.tupleVal [i256Val S y])

/-- The fieldless `Error` value with Rust discriminant `d`. -/
def errorVal {PROP : Type} [BI PROP] (S : Vocab PROP) (d : Int) : S.Value :=
  S.variantVal d S.unitVal

/-- Rust discriminant of `Error::LogUnderflow` (first variant). -/
def LOG_UNDERFLOW : Int := 0

/-- Rust discriminant of `Error::PowUnderflow` (second variant). -/
def POW_UNDERFLOW : Int := 1

/-- The Rust value `Err(e)` of any of the `Result<_, Error>` types
above: variant `Err` (discriminant 1) with its single field, the
`Error` value with discriminant `d`. -/
def errVal {PROP : Type} [BI PROP] (S : Vocab PROP) (d : Int) : S.Value :=
  S.variantVal 1 (S.tupleVal [errorVal S d])

end Price

open Price

/--
P1 (base is exact). For every `s: u16`, `get_base(s)` does not unwind
and, on return, is the `U256` holding
`b = 2^128 + ⌊s * 2^128 / 10_000⌋` (which is below `2^256`, so no
truncation); and for `s` in `1..=200`, `2^128 < b < 2^129`.
-/
def P1_base : Property := fun S =>
  -- For any bin step bin_step,
  ∀ (bin_step : Nat),
    -- PRECONDITIONS
    -- if bin_step is a valid u16,
    bin_step < U16_BOUND →
      -- then get_base(bin_step), needing no resources, does
      -- not unwind; on normal return with value v,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_base»
          [u16Arg S bin_step]
        (S.returns fun v => iprop(
          -- POSTCONDITIONS
          -- there is a natural number b such that
          ∃ b : Nat,
            -- v is the U256 holding b,
            ⌊v = u256Val S b⌋ ∗
            -- b = 2^128 + ⌊bin_step * 2^128 / 10_000⌋ exactly,
            ⌊b = base bin_step⌋ ∗
            -- b is below 2^256 (no U256 truncation),
            ⌊b < U256_BOUND⌋ ∗
            -- if bin_step is in 1..=200, b is above 2^128,
            ⌊ValidBinStep bin_step → SCALE < b⌋ ∗
            -- and if bin_step is in 1..=200, b is below 2^129.
            ⌊ValidBinStep bin_step → b < 2 ^ 129⌋))

/--
P2 (exponent is exact). For every `id < 2^24`, `get_exponent(id)` does
not unwind and, on return, is the `i64` value `id - 2^23`.
-/
def P2_exponent : Property := fun S =>
  -- For any bin id id,
  ∀ (id : Nat),
    -- PRECONDITIONS
    -- if id is below 2^24 (hence a valid u32),
    id < ID_BOUND →
      -- then get_exponent(id), needing no resources, does not
      -- unwind; on normal return with value v,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_exponent»
          [u32Arg S id]
        (S.returns fun v => iprop(
          -- POSTCONDITIONS
          -- v is the i64 integer id - 2^23.
          ⌊v = S.intVal ((id : Int) - (REAL_ID_SHIFT : Int))⌋))

/--
P3 (price defined on the valid range). For every `id < 2^24` and every
`s: u16`, `get_price_from_id(id, s)` does not unwind and, on return, is
`Ok(p)` for some `U256` `p` or `Err(Error::PowUnderflow)`; and when `s`
is in `1..=200` and `id ∈ R(s)` (`|id - 2^23| ≤ ⌊800_000 / s⌋`), it is
`Ok(p)` with `p > 0`. (Every `id ∈ R(s)` is below `2^24`, so the
precondition `id < 2^24` does not narrow the first part.)
-/
def P3_price_defined : Property := fun S =>
  -- For any bin id id and bin step bin_step,
  ∀ (id bin_step : Nat),
    -- PRECONDITIONS
    -- if id is below 2^24 (hence a valid u32),
    id < ID_BOUND →
    -- and bin_step is a valid u16,
    bin_step < U16_BOUND →
      -- then get_price_from_id(id, bin_step), needing no
      -- resources, does not unwind; on normal return with
      -- value r,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_price_from_id»
          [u32Arg S id, u16Arg S bin_step]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- r is Ok(p) for a U256 p (below 2^256), or r is
          -- Err(PowUnderflow);
          ⌊(∃ p : Nat, p < U256_BOUND ∧ r = okU256Val S p) ∨
            r = errVal S POW_UNDERFLOW⌋ ∗
          -- and if bin_step is in 1..=200 and id is in
          -- R(bin_step), r is Ok(p) for a U256 p with p > 0.
          ⌊ValidBinStep bin_step → InValidRange bin_step id →
            ∃ p : Nat, p < U256_BOUND ∧ 0 < p ∧ r = okU256Val S p⌋))

/--
P4 (price rises with the bin id). For `s` in `1..=200` and `id`,
`id + 1` both in `R'(s)` (`|· - 2^23| ≤ ⌊780_000 / s⌋`),
`get_price_from_id(id + 1, s) > get_price_from_id(id, s)`.

The two calls are stated as one nested contract: calling
`get_price_from_id(id, s)` does not unwind, and on its normal return,
calling `get_price_from_id(id + 1, s)` does not unwind either; on that
second normal return, the two results are `Ok(p1)` and `Ok(p2)` with
`p1 < p2`. Both functions need and keep no resources, so this is the
comparison of the two prices as the Rust expression evaluates it. Both
results being `Ok` is part of the claim (the comparison is between
prices), and holds because `R'(s) ⊆ R(s)` (P3).
-/
def P4_price_monotone : Property := fun S =>
  -- For any bin id id and bin step bin_step,
  ∀ (id bin_step : Nat),
    -- PRECONDITIONS
    -- if bin_step is in 1..=200,
    ValidBinStep bin_step →
    -- id is in R'(bin_step),
    InNarrowRange bin_step id →
    -- and id + 1 is in R'(bin_step),
    InNarrowRange bin_step (id + 1) →
      -- then get_price_from_id(id, bin_step), needing no
      -- resources, does not unwind; on normal return with
      -- value r1,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_price_from_id»
          [u32Arg S id, u16Arg S bin_step]
        (S.returns fun r1 =>
          -- get_price_from_id(id + 1, bin_step), needing no
          -- resources, does not unwind; on normal return with
          -- value r2,
          S.call Mir.Fn.«polynium_math::price::get_price_from_id»
            [u32Arg S (id + 1), u16Arg S bin_step]
          (S.returns fun r2 => iprop(
            -- POSTCONDITIONS
            -- there are prices p1 and p2 such that
            ∃ p1 p2 : Nat,
              -- r1 is Ok(p1),
              ⌊r1 = okU256Val S p1⌋ ∗
              -- r2 is Ok(p2),
              ⌊r2 = okU256Val S p2⌋ ∗
              -- p1 is a U256 (below 2^256),
              ⌊p1 < U256_BOUND⌋ ∗
              -- p2 is a U256 (below 2^256),
              ⌊p2 < U256_BOUND⌋ ∗
              -- and the price of id + 1 is strictly greater
              -- than the price of id.
              ⌊p1 < p2⌋)))

/--
P5 (center bin is price 1). For every `s: u16`,
`get_price_from_id(2^23, s)` does not unwind and, on return, is
`Ok(2^128)`.
-/
def P5_center_price : Property := fun S =>
  -- For any bin step bin_step,
  ∀ (bin_step : Nat),
    -- PRECONDITIONS
    -- if bin_step is a valid u16,
    bin_step < U16_BOUND →
      -- then get_price_from_id(2^23, bin_step), needing no
      -- resources, does not unwind; on normal return with
      -- value r,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_price_from_id»
          [u32Arg S REAL_ID_SHIFT, u16Arg S bin_step]
        (S.returns fun r => iprop(
          -- POSTCONDITIONS
          -- r is Ok(2^128), the price 1.0.
          ⌊r = okU256Val S SCALE⌋))

/--
P6 (price to id round trip). For `s` in `1..=200` and `id ∈ R'(s)`,
`get_id_from_price(get_price_from_id(id, s)?, s) = Ok(id)`.

Stated as one nested contract following the Rust expression:
`get_price_from_id(id, s)` does not unwind, and on normal return its
result is `Ok(p)` (so the `?` does not return early); then
`get_id_from_price(p, s)` does not unwind, and on normal return its
result is `Ok(id)`.
-/
def P6_round_trip : Property := fun S =>
  -- For any bin id id and bin step bin_step,
  ∀ (id bin_step : Nat),
    -- PRECONDITIONS
    -- if bin_step is in 1..=200,
    ValidBinStep bin_step →
    -- and id is in R'(bin_step),
    InNarrowRange bin_step id →
      -- then get_price_from_id(id, bin_step), needing no
      -- resources, does not unwind; on normal return with
      -- value r1,
      ⊢ S.call Mir.Fn.«polynium_math::price::get_price_from_id»
          [u32Arg S id, u16Arg S bin_step]
        (S.returns fun r1 => iprop(
          -- POSTCONDITIONS
          -- there is a U256 value price such that
          ∃ price : Nat,
            -- r1 is Ok(price), so the `?` passes price on,
            ⌊r1 = okU256Val S price⌋ ∗
            -- price is a U256 (below 2^256),
            ⌊price < U256_BOUND⌋ ∗
            -- and get_id_from_price(price, bin_step), needing
            -- no resources, does not unwind; on normal return
            -- with value r2,
            S.call Mir.Fn.«polynium_math::price::get_id_from_price»
              [u256Arg S Mir.Fn.«polynium_math::price::get_id_from_price» 0
                price, u16Arg S bin_step]
            (S.returns fun r2 => iprop(
              -- r2 is Ok(id).
              ⌊r2 = okU32Val S id⌋))))

/--
P7 (log2 and pow fail only as documented). For every `U256` `x`,
`log2(x)` does not unwind and, on return, is `Err(Error::LogUnderflow)`
if and only if `x = 0`, and `Ok` otherwise. For every `U256` `x` and
`I256` `y`, `pow(x, y)` does not unwind and, on return, is `Ok` or
`Err(Error::PowUnderflow)`, and it is `Err(Error::PowUnderflow)`
whenever `|y| ≥ 2^20` (with `|MIN| = 2^255`).

The "only if" direction for `log2` follows from the second clause: for
`x ≠ 0` the result is an `Ok`, which is not an `Err`.
-/
def P7_log2_pow : Property := fun S =>
  -- log2 fails exactly at zero:
  (-- for any x,
    ∀ (x : Nat),
      -- PRECONDITIONS
      -- if x is a valid U256,
      x < U256_BOUND →
        -- then log2(x), needing no resources, does not
        -- unwind; on normal return with value r,
        ⊢ S.call Mir.Fn.«polynium_math::u128x128::log2»
            [u256Arg S Mir.Fn.«polynium_math::u128x128::log2» 0 x]
          (S.returns fun r => iprop(
            -- POSTCONDITIONS
            -- if x = 0, r is Err(LogUnderflow);
            ⌊x = 0 → r = errVal S LOG_UNDERFLOW⌋ ∗
            -- and if x ≠ 0, r is Ok(y) for an I256 y.
            ⌊x ≠ 0 → ∃ y : Int, -(I256_HALF : Int) ≤ y ∧
              y < (I256_HALF : Int) ∧ r = okI256Val S y⌋))) ∧
  -- and pow fails only with PowUnderflow, and always when
  -- |y| ≥ 2^20:
  (-- for any x and y,
    ∀ (x : Nat) (y : Int),
      -- PRECONDITIONS
      -- if x is a valid U256,
      x < U256_BOUND →
      -- and y is a valid I256 (-2^255 ≤ y < 2^255),
      -(I256_HALF : Int) ≤ y → y < (I256_HALF : Int) →
        -- then pow(x, y), needing no resources, does not
        -- unwind; on normal return with value r,
        ⊢ S.call Mir.Fn.«polynium_math::u128x128::pow»
            [u256Arg S Mir.Fn.«polynium_math::u128x128::pow» 0 x,
             i256Arg S Mir.Fn.«polynium_math::u128x128::pow» 1 y]
          (S.returns fun r => iprop(
            -- POSTCONDITIONS
            -- r is Ok(p) for a U256 p (below 2^256), or r is
            -- Err(PowUnderflow);
            ⌊(∃ p : Nat, p < U256_BOUND ∧ r = okU256Val S p) ∨
              r = errVal S POW_UNDERFLOW⌋ ∗
            -- and if |y| ≥ 2^20, r is Err(PowUnderflow).
            ⌊POW_EXPONENT_LIMIT ≤ y.natAbs →
              r = errVal S POW_UNDERFLOW⌋)))

end Spec
