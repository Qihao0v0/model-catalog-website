#![no_std]
// Optional SIMD kernel for the six 512x512 frozen matrices. No weights
// compiled in. The host fills the buffers only after verifying the PT file.
use core::arch::wasm32::*;
use core::ptr::addr_of_mut;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { unreachable() }

const N: usize = 512;
static mut MATRICES: [f32; 6*N*N] = [0.; 6*N*N];
static mut INPUT: [f64; N] = [0.; N];
static mut OUTPUT: [f64; N] = [0.; N];

#[no_mangle]
pub extern "C" fn matrices() -> *mut f32 { addr_of_mut!(MATRICES).cast() }
#[no_mangle]
pub extern "C" fn input() -> *mut f64 { addr_of_mut!(INPUT).cast() }
#[no_mangle]
pub extern "C" fn output() -> *mut f64 { addr_of_mut!(OUTPUT).cast() }

#[inline(always)]
unsafe fn pair(w: *const f32, x: *const f64) -> v128 {
    let coeff = f64x2_promote_low_f32x4(v128_load64_zero(w.cast()));
    f64x2_mul(coeff, v128_load(x.cast()))
}

// Match the four interleaved sums and the final pairwise addition in JS.
#[no_mangle]
pub extern "C" fn multiply(index: usize) {
    if index >= 6 { return }
    unsafe {
        let mut w = matrices().add(index*N*N);
        for row in 0..N {
            let mut a = f64x2_splat(0.);
            let mut b = f64x2_splat(0.);
            for j in (0..N).step_by(16) {
                for k in (0..16).step_by(4) {
                    a = f64x2_add(a, pair(w.add(k), input().add(j+k)));
                    b = f64x2_add(b, pair(w.add(k+2), input().add(j+k+2)));
                }
                w = w.add(16);
            }
            *output().add(row) = (f64x2_extract_lane::<0>(a) + f64x2_extract_lane::<1>(a))
                + (f64x2_extract_lane::<0>(b) + f64x2_extract_lane::<1>(b));
        }
    }
}
