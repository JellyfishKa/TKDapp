import qrcode from 'qrcode-generator';

/**
 * QR code of a text (the otpauth:// link of the authenticator setup) as rows of dark / light modules, drawn by
 * src/security/QrCode.tsx with plain Views. Pure JS, works offline; error correction M.
 */
export function qrMatrix(text: string): boolean[][] {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => code.isDark(row, col)));
}
