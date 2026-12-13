# Building the public specifications

These instructions check that the delivered public specification files
compile on their own. They do **not** rerun the implementation proofs.

Delivered public modules (keep them at these paths):

- `Spec/Fee.lean` — public contracts P9–P13 for `polynium-math/src/fee.rs`
- `Spec/Price.lean` — public contracts P1–P7 for `polynium-math/src/price.rs`
  and `polynium-math/src/u128x128.rs` (`log2`, `pow`)
- `Spec/Rust.lean` — generated public function handles for the crate
- `SepLogic/` — public vocabulary used by the contracts (delivered separately)

## Steps

1. Install `elan` (the Lean toolchain manager):
   <https://github.com/leanprover/elan>.
2. Create a directory with `Spec/` and `SepLogic/` side by side, and put the
   following two files next to them.

`lean-toolchain`:

```
leanprover/lean4:v4.37.0-rc2
```

`lakefile.toml`:

```toml
name = "polynium-math-specs"
defaultTargets = ["Spec", "SepLogic"]

[[require]]
name = "iris"
git.url = "https://github.com/leanprover-community/iris-lean"
git.subDir = "Iris"
rev = "086bb5c06399a1ef56c6f1263a1bf1f75399defe"

[[require]]
name = "Qq"
git = "https://github.com/leanprover-community/quote4"
rev = "7a1919c71246628c549c802b971212a21af77eb3"

[[require]]
name = "batteries"
git = "https://github.com/leanprover-community/batteries"
rev = "e8e5cbcdeaa844fd93d3b5cab6b64b05f16d633b"

[[require]]
name = "mathlib"
git = "https://github.com/leanprover-community/mathlib4.git"
rev = "0c200c9b54fe785fbaeea52be8f47c60245788bc"

[[lean_lib]]
name = "Spec"
globs = ["Spec.+"]

[[lean_lib]]
name = "SepLogic"
globs = ["SepLogic.+"]
```

3. From that directory run:

```
lake update
lake exe cache get   # optional: downloads prebuilt Mathlib files
lake build
```

A successful `lake build` shows that the specifications type-check against
the public vocabulary. It does not re-check the proofs that the Rust
implementation satisfies them.
