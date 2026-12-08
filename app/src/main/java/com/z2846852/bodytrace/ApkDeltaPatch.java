package com.z2846852.bodytrace;

import java.io.File;

/** Host-compatible forwarding shim; actual decoder is the registered MyKit snapshot. */
final class ApkDeltaPatch {
    static String sha256(File file) throws Exception { return com.z2846852.mykit.ApkDeltaPatch.sha256(file); }
    static void apply(File oldApk,File patchFile,File outputApk) throws Exception {
        com.z2846852.mykit.ApkDeltaPatch.apply(oldApk,patchFile,outputApk);
    }
}
