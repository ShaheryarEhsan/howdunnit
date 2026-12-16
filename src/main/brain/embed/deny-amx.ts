import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Compiled on Linux, in this process, before onnxruntime-node loads. The string is the source so a
// bundled main file still has it. tsx would try to parse a separate .c import as JavaScript.
const source = `/* Blocks the syscall ONNX Runtime uses to turn on AMX. A preempted tile register
 * changes the vector for the same text. Every other syscall is allowed. */
#define _GNU_SOURCE

#include <errno.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <node_api.h>
#include <stddef.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#define ARCH_REQ_XCOMP_PERM 0x1023

static int install_filter(void) {
  struct sock_filter filter[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_arch_prctl, 0, 3),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH_REQ_XCOMP_PERM, 0, 1),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | (EPERM & SECCOMP_RET_DATA)),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog prog = {
      .len = (unsigned short)(sizeof(filter) / sizeof(filter[0])),
      .filter = filter,
  };
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return -1;
  if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &prog) != 0) return -1;
  return 0;
}

static napi_value install(napi_env env, napi_callback_info info) {
  (void)info;
  if (install_filter() != 0) {
    napi_throw_error(env, NULL, "The embedding model could not disable AMX.");
    return NULL;
  }
  napi_value undef;
  napi_get_undefined(env, &undef);
  return undef;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, install, NULL, &fn);
  napi_set_named_property(env, exports, "install", fn);
  return exports;
}
`;

let installed = false;

/** Reason code when the prebuilt guard cannot be loaded. Callers match this, not a sentence. */
export const AMX_GUARD_MISSING = 'amx-guard-missing';

export interface AmxGuardStandIn {
  platform: NodeJS.Platform;
  arch: string;
  addonPath: string;
}

/**
 * On Linux, stop ONNX Runtime enabling AMX before it is imported.
 * A preempted AMX tile register changes the vector for the same text. The AVX path does not.
 * No-op on every other system, and safe to call twice.
 */
export function denyAmxForEmbedder(_standIn?: AmxGuardStandIn): void {
  if (process.platform !== 'linux' || installed) return;
  const dir = mkdtempSync(join(tmpdir(), 'howdunnit-amx-'));
  const cFile = join(dir, 'deny-amx.c');
  const addon = join(dir, 'deny-amx.node');
  writeFileSync(cFile, source);
  const include = join(dirname(process.execPath), '..', 'include', 'node');
  execFileSync('gcc', ['-shared', '-fPIC', `-I${include}`, '-o', addon, cFile], { stdio: 'pipe' });
  const local = createRequire(import.meta.url);
  (local(addon) as { install: () => void }).install();
  installed = true;
}
