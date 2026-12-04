import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';

const onnx = 'node_modules/onnxruntime-node/bin/napi-v6';

describe('Windows pack file patterns', () => {
  it('keeps one arch-aware exclude list and does not drop every arm64 binary', () => {
    const files = pkg.build.files;
    expect(files).toContain(`!${onnx}/darwin\${/*}`);
    expect(files).toContain(`!${onnx}/linux\${/*}`);
    expect(files).toContain(`!${onnx}/win32/!(\${arch})\${/*}`);
    for (const dll of ['DirectML.dll', 'dxcompiler.dll', 'dxil.dll']) {
      expect(files).toContain(`!${onnx}/win32/\${arch}/${dll}`);
    }
    expect(files.some((pattern) => pattern.includes('win32/arm64/**'))).toBe(false);
  });
});
