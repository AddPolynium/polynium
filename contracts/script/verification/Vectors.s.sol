// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import {Script} from "forge-std/Script.sol";

import {PriceHelper} from "../../src/libraries/PriceHelper.sol";
import {FeeHelper} from "../../src/libraries/FeeHelper.sol";
import {BinHelper} from "../../src/libraries/BinHelper.sol";
import {PairParameterHelper} from "../../src/libraries/PairParameterHelper.sol";
import {Uint128x128Math} from "../../src/libraries/math/Uint128x128Math.sol";
import {Uint256x256Math} from "../../src/libraries/math/Uint256x256Math.sol";

/// @notice External wrappers around the internal library functions, so the script can call them
/// with try/catch and record either the return values or the revert data.
contract MathHarness {
    function getBase(uint16 s) external pure returns (uint256) {
        return PriceHelper.getBase(s);
    }

    function getExponent(uint24 id) external pure returns (int256) {
        return PriceHelper.getExponent(id);
    }

    function getPriceFromId(uint24 id, uint16 s) external pure returns (uint256) {
        return PriceHelper.getPriceFromId(id, s);
    }

    function getIdFromPrice(uint256 p, uint16 s) external pure returns (uint24) {
        return PriceHelper.getIdFromPrice(p, s);
    }

    function log2(uint256 x) external pure returns (int256) {
        return Uint128x128Math.log2(x);
    }

    function pow(uint256 x, int256 y) external pure returns (uint256) {
        return Uint128x128Math.pow(x, y);
    }

    function mulDivRoundDown(uint256 x, uint256 y, uint256 d) external pure returns (uint256) {
        return Uint256x256Math.mulDivRoundDown(x, y, d);
    }

    function mulDivRoundUp(uint256 x, uint256 y, uint256 d) external pure returns (uint256) {
        return Uint256x256Math.mulDivRoundUp(x, y, d);
    }

    function mulShiftRoundDown(uint256 x, uint256 y, uint8 o) external pure returns (uint256) {
        return Uint256x256Math.mulShiftRoundDown(x, y, o);
    }

    function mulShiftRoundUp(uint256 x, uint256 y, uint8 o) external pure returns (uint256) {
        return Uint256x256Math.mulShiftRoundUp(x, y, o);
    }

    function shiftDivRoundDown(uint256 x, uint8 o, uint256 d) external pure returns (uint256) {
        return Uint256x256Math.shiftDivRoundDown(x, o, d);
    }

    function shiftDivRoundUp(uint256 x, uint8 o, uint256 d) external pure returns (uint256) {
        return Uint256x256Math.shiftDivRoundUp(x, o, d);
    }

    function getFeeAmountFrom(uint128 a, uint128 f) external pure returns (uint128) {
        return FeeHelper.getFeeAmountFrom(a, f);
    }

    function getFeeAmount(uint128 a, uint128 f) external pure returns (uint128) {
        return FeeHelper.getFeeAmount(a, f);
    }

    function getCompositionFee(uint128 a, uint128 f) external pure returns (uint128) {
        return FeeHelper.getCompositionFee(a, f);
    }

    function getProtocolFeeAmount(uint128 a, uint128 share) external pure returns (uint128) {
        return FeeHelper.getProtocolFeeAmount(a, share);
    }

    function getTotalFee(bytes32 params, uint16 s) external pure returns (uint128) {
        return PairParameterHelper.getTotalFee(params, s);
    }

    function getLiquidity(uint256 x, uint256 y, uint256 price) external pure returns (uint256) {
        return BinHelper.getLiquidity(x, y, price);
    }

    function getAmountOutOfBin(bytes32 r, uint256 burn, uint256 supply) external pure returns (bytes32) {
        return BinHelper.getAmountOutOfBin(r, burn, supply);
    }

    function getAmounts(bytes32 r, bytes32 params, uint16 s, bool swapForY, uint24 activeId, bytes32 left)
        external
        pure
        returns (bytes32, bytes32, bytes32)
    {
        return BinHelper.getAmounts(r, params, s, swapForY, activeId, left);
    }
}

/// @notice Writes differential vectors (inputs and outputs of the real Solidity libraries) as JSON lines to
/// verification/polynium-math/vectors/vectors.jsonl. The Rust reference (verification/polynium-math) must match
/// every line bit for bit, including which error a reverting call raises.
///
/// Run from contracts/:  forge script script/verification/Vectors.s.sol --tc Vectors
/// Inputs are deterministic (keccak chain from a fixed seed), so the file is reproducible.
contract Vectors is Script {
    string constant OUT = "../verification/polynium-math/vectors/vectors.jsonl";
    uint24 constant C = 1 << 23;

    MathHarness h;
    uint256 seed = uint256(keccak256("polynium-math vectors v1"));
    uint256 public count;

    function run() external {
        h = new MathHarness();
        vm.writeFile(OUT, "");

        _base();
        _exponent();
        _priceFromId();
        _idFromPrice();
        _log2();
        _pow();
        _mulDiv();
        _fees();
        _totalFee();
        _liquidity();
        _amountOut();
        _amounts();
    }

    // ---------------------------------------------------------------- helpers

    function _rand() internal returns (uint256) {
        seed = uint256(keccak256(abi.encode(seed)));
        return seed;
    }

    /// @dev A random number of 0..maxBits bits (bit length itself random), so small and large values both appear.
    function _bits(uint256 maxBits) internal returns (uint256) {
        uint256 b = _rand() % (maxBits + 1);
        if (b == 0) return 0;
        return _rand() >> (256 - b);
    }

    function _q(uint256 v) internal pure returns (string memory) {
        return string.concat('"', vm.toString(v), '"');
    }

    function _qi(int256 v) internal pure returns (string memory) {
        return string.concat('"', vm.toString(v), '"');
    }

    function _j(string memory a, string memory b) internal pure returns (string memory) {
        return string.concat(a, ",", b);
    }

    function _errStr(bytes memory err) internal pure returns (string memory) {
        if (err.length < 4) return "empty";
        bytes4 sel = bytes4(err);
        if (sel == 0x4e487b71 && err.length >= 36) {
            uint256 code;
            assembly {
                code := mload(add(err, 36))
            }
            return string.concat("panic:", vm.toString(code));
        }
        return vm.toString(abi.encodePacked(sel));
    }

    function _ok(string memory f, string memory ins, string memory outs) internal {
        vm.writeLine(OUT, string.concat('{"f":"', f, '","i":[', ins, '],"o":[', outs, "]}"));
        count++;
    }

    function _err(string memory f, string memory ins, bytes memory err) internal {
        vm.writeLine(OUT, string.concat('{"f":"', f, '","i":[', ins, '],"e":"', _errStr(err), '"}'));
        count++;
    }

    /// @dev floor(800_000 / s): the documented "valid range" half-width for bin step s (PROPERTIES.md, P3).
    function _range(uint16 s) internal pure returns (uint256) {
        return 800_000 / uint256(s);
    }

    // ---------------------------------------------------------------- price

    function _base() internal {
        for (uint256 s = 0; s <= 200; s++) _baseOne(uint16(s));
        for (uint256 k = 0; k < 20; k++) _baseOne(uint16(_rand()));
        _baseOne(type(uint16).max);
    }

    function _baseOne(uint16 s) internal {
        _ok("getBase", _q(s), _q(h.getBase(s)));
    }

    function _exponent() internal {
        uint24[9] memory ids = [uint24(0), 1, C - 1, C, C + 1, type(uint24).max, type(uint24).max - 1, 1 << 22, 3 << 22];
        for (uint256 k = 0; k < ids.length; k++) _ok("getExponent", _q(ids[k]), _qi(h.getExponent(ids[k])));
        for (uint256 k = 0; k < 20; k++) {
            uint24 id = uint24(_rand());
            _ok("getExponent", _q(id), _qi(h.getExponent(id)));
        }
    }

    function _priceOne(uint24 id, uint16 s) internal {
        string memory ins = _j(_q(id), _q(s));
        try h.getPriceFromId(id, s) returns (uint256 p) {
            _ok("getPriceFromId", ins, _q(p));
        } catch (bytes memory e) {
            _err("getPriceFromId", ins, e);
        }
    }

    function _priceFromId() internal {
        for (uint256 si = 1; si <= 200; si++) {
            uint16 s = uint16(si);
            uint24 e = uint24(_range(s));
            _priceOne(C, s);
            _priceOne(C + 1, s);
            _priceOne(C - 1, s);
            _priceOne(C + e, s);
            _priceOne(C - e, s);
            _priceOne(C + e - 1, s);
            _priceOne(C - e + 1, s);
            _priceOne(C + e + 1, s);
            _priceOne(C - e - 1, s);
            _priceOne(C + (1 << 20) - 1, s);
            _priceOne(C - (1 << 20) + 1, s);
            _priceOne(C + (1 << 20), s);
            for (uint256 k = 0; k < 4; k++) {
                uint24 off = uint24(_rand() % (2 * uint256(e) + 1));
                _priceOne(C - e + off, s);
            }
        }
        // out-of-range and odd bin steps
        _priceOne(0, 1);
        _priceOne(type(uint24).max, 1);
        _priceOne(C, 0);
        _priceOne(C + 12345, 0);
        _priceOne(C - 12345, 0);
        for (uint256 k = 0; k < 20; k++) {
            _priceOne(uint24(_rand()), uint16(_rand()));
        }
    }

    function _idOne(uint256 p, uint16 s) internal {
        string memory ins = _j(_q(p), _q(s));
        try h.getIdFromPrice(p, s) returns (uint24 id) {
            _ok("getIdFromPrice", ins, _q(id));
        } catch (bytes memory e) {
            _err("getIdFromPrice", ins, e);
        }
    }

    function _idFromPrice() internal {
        for (uint256 si = 1; si <= 200; si++) {
            uint16 s = uint16(si);
            uint256 e = _range(s);
            for (uint256 k = 0; k < 2; k++) {
                uint24 id = uint24(C - e + (_rand() % (2 * e + 1)));
                try h.getPriceFromId(id, s) returns (uint256 p) {
                    _idOne(p, s);
                    _idOne(p - 1, s);
                    _idOne(p + 1, s);
                } catch {}
            }
            // the range edges
            _idOne(h.getPriceFromId(uint24(C + e), s), s);
            _idOne(h.getPriceFromId(uint24(C - e), s), s);
            _idOne(_bits(256), s);
        }
        uint256[6] memory edge = [uint256(0), 1, 2, 1 << 128, type(uint256).max, (1 << 128) + 1];
        for (uint256 k = 0; k < edge.length; k++) {
            _idOne(edge[k], 1);
            _idOne(edge[k], 0);
            _idOne(edge[k], 200);
        }
    }

    // ---------------------------------------------------------------- 128.128 math

    function _log2One(uint256 x) internal {
        try h.log2(x) returns (int256 r) {
            _ok("log2", _q(x), _qi(r));
        } catch (bytes memory e) {
            _err("log2", _q(x), e);
        }
    }

    function _log2() internal {
        for (uint256 b = 1; b <= 256; b++) {
            uint256 x = _rand() >> (256 - b);
            x |= 1 << (b - 1);
            _log2One(x);
        }
        uint256[10] memory edge =
            [uint256(0), 1, 2, 3, 1 << 127, 1 << 128, (1 << 128) - 1, (1 << 128) + 1, type(uint256).max, 1 << 255];
        for (uint256 k = 0; k < edge.length; k++) _log2One(edge[k]);
    }

    function _powOne(uint256 x, int256 y) internal {
        string memory ins = _j(_q(x), _qi(y));
        try h.pow(x, y) returns (uint256 r) {
            _ok("pow", ins, _q(r));
        } catch (bytes memory e) {
            _err("pow", ins, e);
        }
    }

    function _pow() internal {
        for (uint256 k = 0; k < 150; k++) {
            uint256 x = _bits(256);
            int256 y = int256(_rand() % (1 << 21)) - int256(1 << 20);
            if (k % 3 == 0) y = y / int256(1 + (_rand() % 4096));
            _powOne(x, y);
        }
        for (uint256 k = 0; k < 150; k++) {
            uint256 x = PriceHelper.getBase(uint16(1 + (_rand() % 200)));
            if (k % 2 == 0) x = type(uint256).max / x; // below 1.0
            int256 y = int256(_rand() % 20_001) - 10_000;
            _powOne(x, y);
        }
        _powOne(1 << 128, 0);
        _powOne(0, 1);
        _powOne(0, -1);
        _powOne(1 << 128, type(int256).min);
        _powOne(1 << 128, type(int256).max);
        _powOne(1 << 128, (1 << 20) - 1);
        _powOne(1 << 128, 1 << 20);
        _powOne(1 << 128, -(1 << 20) + 1);
        _powOne(1 << 128, -(1 << 20));
    }

    // ---------------------------------------------------------------- 256x256 math

    function _mdOne(string memory f, uint256 x, uint256 y, uint256 d) internal {
        string memory ins = _j(_j(_q(x), _q(y)), _q(d));
        bytes4 sel = bytes4(keccak256(bytes(string.concat(f, "(uint256,uint256,uint256)"))));
        (bool ok, bytes memory ret) = address(h).staticcall(abi.encodeWithSelector(sel, x, y, d));
        if (ok) _ok(f, ins, _q(abi.decode(ret, (uint256))));
        else _err(f, ins, ret);
    }

    function _msOne(string memory f, uint256 x, uint256 y, uint8 o) internal {
        string memory ins = _j(_j(_q(x), _q(y)), _q(o));
        bytes4 sel = bytes4(keccak256(bytes(string.concat(f, "(uint256,uint256,uint8)"))));
        (bool ok, bytes memory ret) = address(h).staticcall(abi.encodeWithSelector(sel, x, y, o));
        if (ok) _ok(f, ins, _q(abi.decode(ret, (uint256))));
        else _err(f, ins, ret);
    }

    function _sdOne(string memory f, uint256 x, uint8 o, uint256 d) internal {
        string memory ins = _j(_j(_q(x), _q(o)), _q(d));
        bytes4 sel = bytes4(keccak256(bytes(string.concat(f, "(uint256,uint8,uint256)"))));
        (bool ok, bytes memory ret) = address(h).staticcall(abi.encodeWithSelector(sel, x, o, d));
        if (ok) _ok(f, ins, _q(abi.decode(ret, (uint256))));
        else _err(f, ins, ret);
    }

    function _mulDiv() internal {
        for (uint256 k = 0; k < 120; k++) {
            uint256 x = _bits(256);
            uint256 y = _bits(256);
            uint256 d = k % 25 == 0 ? 0 : _bits(256);
            if (d == 0 && k % 25 != 0) d = 1;
            _mdOne("mulDivRoundDown", x, y, d);
            _mdOne("mulDivRoundUp", x, y, d);
        }
        for (uint256 k = 0; k < 120; k++) {
            uint256 x = _bits(256);
            uint256 y = _bits(256);
            uint8 o = k % 2 == 0 ? 128 : uint8(_rand());
            _msOne("mulShiftRoundDown", x, y, o);
            _msOne("mulShiftRoundUp", x, y, o);
        }
        for (uint256 k = 0; k < 120; k++) {
            uint256 x = _bits(256);
            uint8 o = k % 2 == 0 ? 128 : uint8(_rand());
            uint256 d = k % 25 == 0 ? 0 : _bits(256);
            if (d == 0 && k % 25 != 0) d = 1;
            _sdOne("shiftDivRoundDown", x, o, d);
            _sdOne("shiftDivRoundUp", x, o, d);
        }
        _mdOne("mulDivRoundUp", type(uint256).max, type(uint256).max, type(uint256).max);
        _mdOne("mulDivRoundUp", type(uint256).max, 3, 2);
        _msOne("mulShiftRoundUp", type(uint256).max, 1, 0);
        _msOne("mulShiftRoundUp", type(uint256).max, 2, 1);
        _sdOne("shiftDivRoundUp", type(uint256).max, 0, 1);
    }

    // ---------------------------------------------------------------- fees

    function _feeOne(string memory f, uint128 a, uint128 fee) internal {
        string memory ins = _j(_q(a), _q(fee));
        bytes4 sel = bytes4(keccak256(bytes(string.concat(f, "(uint128,uint128)"))));
        (bool ok, bytes memory ret) = address(h).staticcall(abi.encodeWithSelector(sel, a, fee));
        if (ok) _ok(f, ins, _q(abi.decode(ret, (uint128))));
        else _err(f, ins, ret);
    }

    function _pickFee(uint256 k) internal returns (uint128) {
        uint256 m = k % 8;
        if (m == 0) return 0;
        if (m == 1) return 1;
        if (m == 2) return 0.1e18;
        if (m == 3) return 0.1e18 + 1;
        if (m == 4) return uint128(_rand());
        return uint128(_rand() % (0.1e18 + 1));
    }

    function _pickShare(uint256 k) internal returns (uint128) {
        uint256 m = k % 6;
        if (m == 0) return 0;
        if (m == 1) return 2_500;
        if (m == 2) return 2_501;
        if (m == 3) return uint128(_rand());
        return uint128(_rand() % 2_501);
    }

    function _fees() internal {
        for (uint256 k = 0; k < 160; k++) {
            uint128 a = k % 20 == 0 ? type(uint128).max : uint128(_bits(128));
            uint128 fee = _pickFee(k);
            _feeOne("getFeeAmountFrom", a, fee);
            _feeOne("getFeeAmount", a, fee);
            _feeOne("getCompositionFee", a, fee);
            _feeOne("getProtocolFeeAmount", a, _pickShare(k));
        }
    }

    function _params(uint256 baseFactor, uint256 vfc, uint256 volAcc) internal pure returns (bytes32) {
        return bytes32((baseFactor & 0xffff) | ((vfc & 0xffffff) << 54) | ((volAcc & 0xfffff) << 112));
    }

    function _totalFee() internal {
        for (uint256 k = 0; k < 160; k++) {
            bytes32 params = k % 4 == 0 ? bytes32(_rand()) : _params(_rand(), k % 3 == 0 ? 0 : _rand(), _rand());
            uint16 s = k % 2 == 0 ? uint16(1 + (_rand() % 200)) : uint16(_rand());
            string memory ins = _j(_q(uint256(params)), _q(s));
            try h.getTotalFee(params, s) returns (uint128 r) {
                _ok("getTotalFee", ins, _q(r));
            } catch (bytes memory e) {
                _err("getTotalFee", ins, e);
            }
        }
    }

    // ---------------------------------------------------------------- bins

    function _liqOne(uint256 x, uint256 y, uint256 p) internal {
        string memory ins = _j(_j(_q(x), _q(y)), _q(p));
        try h.getLiquidity(x, y, p) returns (uint256 r) {
            _ok("getLiquidity", ins, _q(r));
        } catch (bytes memory e) {
            _err("getLiquidity", ins, e);
        }
    }

    function _liquidity() internal {
        for (uint256 k = 0; k < 200; k++) {
            uint256 x = _bits(k % 2 == 0 ? 128 : 256);
            uint256 y = _bits(k % 2 == 0 ? 128 : 256);
            uint256 p;
            if (k % 3 == 0) {
                uint16 s = uint16(1 + (_rand() % 200));
                uint256 e = _range(s);
                p = h.getPriceFromId(uint24(C - e + (_rand() % (2 * e + 1))), s);
            } else {
                p = _bits(256);
            }
            _liqOne(x, y, p);
        }
    }

    function _amountOut() internal {
        for (uint256 k = 0; k < 160; k++) {
            bytes32 r = bytes32(_bits(128) | (_bits(128) << 128));
            uint256 supply = _bits(k % 4 == 0 ? 256 : 160);
            uint256 burn = k % 5 == 0 ? _bits(256) : (supply == 0 ? 0 : _rand() % (supply + 1));
            string memory ins = _j(_j(_q(uint256(r)), _q(burn)), _q(supply));
            try h.getAmountOutOfBin(r, burn, supply) returns (bytes32 o) {
                _ok("getAmountOutOfBin", ins, _q(uint256(o)));
            } catch (bytes memory e) {
                _err("getAmountOutOfBin", ins, e);
            }
        }
    }

    function _amountsOne(bytes32 r, bytes32 params, uint16 s, bool swapForY, uint24 id, bytes32 left) internal {
        string memory ins = string.concat(
            _j(_j(_q(uint256(r)), _q(uint256(params))), _q(s)),
            ",",
            _j(_j(_q(swapForY ? 1 : 0), _q(id)), _q(uint256(left)))
        );
        try h.getAmounts(r, params, s, swapForY, id, left) returns (bytes32 a, bytes32 b, bytes32 c) {
            _ok("getAmounts", ins, _j(_j(_q(uint256(a)), _q(uint256(b))), _q(uint256(c))));
        } catch (bytes memory e) {
            _err("getAmounts", ins, e);
        }
    }

    function _amounts() internal {
        for (uint256 k = 0; k < 700; k++) {
            uint16 s = uint16(1 + (_rand() % 200));
            uint256 e = _range(s);
            uint24 id = k % 50 == 0 ? uint24(_rand()) : uint24(C - e + (_rand() % (2 * e + 1)));
            if (k % 7 == 0) id = uint24(C - 2000 + (_rand() % 4001)); // realistic prices
            bytes32 params;
            if (k % 25 == 0) params = bytes32(_rand());
            else params = _params(_rand() % 5_000, k % 3 == 0 ? 0 : _rand() % 2_000_000, _rand() % 500_000);
            uint256 rx = _bits(128);
            uint256 ry = _bits(128);
            if (k % 10 == 0) rx = 0;
            if (k % 10 == 1) ry = 0;
            bytes32 r = bytes32(rx | (ry << 128));
            bytes32 left = bytes32(_bits(128) | (_bits(128) << 128));
            _amountsOne(r, params, s, k % 2 == 0, id, left);
        }
    }
}
