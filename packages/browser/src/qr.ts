/**
 * A QR code for the authenticator app's `otpauth://` address, drawn in the
 * browser so the secret it carries never leaves the page for an image
 * service. Byte mode, error correction level M, the smallest version that
 * holds the text, and the mask with the lowest penalty: what the hosted
 * pages draw on the server, as the same kind of SVG.
 */

/** Error-correction codewords per block at level M, by version. */
const ECC_PER_BLOCK = [
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26,
  26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  28, 28, 28,
];

/** Error-correction blocks at level M, by version. */
const ECC_BLOCKS = [
  -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17,
  18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

/** Level M's two format bits. */
const FORMAT_BITS_M = 0;

const QUIET_ZONE = 4;

/** The dark modules of a QR code, `true` for dark, by row then column. */
export type QrMatrix = boolean[][];

function bit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;

  if (version >= 2) {
    const alignments = Math.floor(version / 7) + 2;

    result -= (25 * alignments - 10) * alignments - 55;

    if (version >= 7) {
      result -= 36;
    }
  }

  return result;
}

function dataCodewords(version: number): number {
  return (
    Math.floor(rawDataModules(version) / 8) -
    (ECC_PER_BLOCK[version] as number) * (ECC_BLOCKS[version] as number)
  );
}

function alignmentPositions(version: number): number[] {
  if (version === 1) {
    return [];
  }

  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step =
    version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const result = [6];

  for (let position = size - 7; result.length < count; position -= step) {
    result.splice(1, 0, position);
  }

  return result;
}

function multiply(x: number, y: number): number {
  let z = 0;

  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }

  return z;
}

function divisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  let root = 1;

  result[degree - 1] = 1;

  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = multiply(result[j] as number, root);

      if (j + 1 < degree) {
        result[j] = (result[j] as number) ^ (result[j + 1] as number);
      }
    }

    root = multiply(root, 0x02);
  }

  return result;
}

function remainder(data: number[], by: number[]): number[] {
  const result = by.map(() => 0);

  for (const byte of data) {
    const factor = byte ^ (result.shift() as number);

    result.push(0);
    by.forEach((coefficient, i) => {
      result[i] = (result[i] as number) ^ multiply(coefficient, factor);
    });
  }

  return result;
}

/** The data codewords, split into blocks, each given its correction, and interleaved. */
function withCorrection(data: number[], version: number): number[] {
  const blocks = ECC_BLOCKS[version] as number;
  const eccLength = ECC_PER_BLOCK[version] as number;
  const raw = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blocks - (raw % blocks);
  const shortLength = Math.floor(raw / blocks);
  const by = divisor(eccLength);
  const built: number[][] = [];

  for (let i = 0, at = 0; i < blocks; i += 1) {
    const length = shortLength - eccLength + (i < shortBlocks ? 0 : 1);
    const part = data.slice(at, at + length);

    at += length;

    const block = [...part, ...remainder(part, by)];

    // A short block gets a placeholder where a long one has its extra
    // codeword, so every block lines up for the interleave.
    if (i < shortBlocks) {
      block.splice(shortLength - eccLength, 0, 0);
    }

    built.push(block);
  }

  const result: number[] = [];

  for (let i = 0; i < (built[0] as number[]).length; i += 1) {
    built.forEach((block, j) => {
      if (i !== shortLength - eccLength || j >= shortBlocks) {
        result.push(block[i] as number);
      }
    });
  }

  return result;
}

/** The text's codewords in byte mode for `version`, terminated and padded. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const append = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };
  const capacity = dataCodewords(version) * 8;

  append(0b0100, 4);
  append(bytes.length, version <= 9 ? 8 : 16);

  for (const byte of bytes) {
    append(byte, 8);
  }

  append(0, Math.min(4, capacity - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);

  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) {
    append(pad, 8);
  }

  const result: number[] = [];

  for (let i = 0; i < bits.length; i += 8) {
    result.push(bits.slice(i, i + 8).reduce((byte, one) => (byte << 1) | one));
  }

  return result;
}

class QrSymbol {
  readonly size: number;
  readonly modules: boolean[][];
  readonly reserved: boolean[][];

  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.reserved = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
  }

  set(x: number, y: number, dark: boolean): void {
    (this.modules[y] as boolean[])[x] = dark;
    (this.reserved[y] as boolean[])[x] = true;
  }

  drawFunctionPatterns(): void {
    const size = this.size;

    for (let i = 0; i < size; i += 1) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }

    this.finder(3, 3);
    this.finder(size - 4, 3);
    this.finder(3, size - 4);

    const positions = alignmentPositions(this.version);
    const last = positions.length - 1;

    positions.forEach((y, i) => {
      positions.forEach((x, j) => {
        const corner =
          (i === 0 && j === 0) ||
          (i === 0 && j === last) ||
          (i === last && j === 0);

        if (!corner) {
          this.alignment(x, y);
        }
      });
    });

    this.drawFormat(0);
    this.drawVersion();
  }

  finder(cx: number, cy: number): void {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;

        if (x >= 0 && x < this.size && y >= 0 && y < this.size) {
          this.set(x, y, distance !== 2 && distance !== 4);
        }
      }
    }
  }

  alignment(cx: number, cy: number): void {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        this.set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  drawFormat(mask: number): void {
    const data = (FORMAT_BITS_M << 3) | mask;
    let rem = data;

    for (let i = 0; i < 10; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }

    const bits = ((data << 10) | rem) ^ 0x5412;
    const size = this.size;

    for (let i = 0; i <= 5; i += 1) {
      this.set(8, i, bit(bits, i));
    }

    this.set(8, 7, bit(bits, 6));
    this.set(8, 8, bit(bits, 7));
    this.set(7, 8, bit(bits, 8));

    for (let i = 9; i < 15; i += 1) {
      this.set(14 - i, 8, bit(bits, i));
    }

    for (let i = 0; i < 8; i += 1) {
      this.set(size - 1 - i, 8, bit(bits, i));
    }

    for (let i = 8; i < 15; i += 1) {
      this.set(8, size - 15 + i, bit(bits, i));
    }

    this.set(8, size - 8, true);
  }

  drawVersion(): void {
    if (this.version < 7) {
      return;
    }

    let rem = this.version;

    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }

    const bits = (this.version << 12) | rem;

    for (let i = 0; i < 18; i += 1) {
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);

      this.set(a, b, bit(bits, i));
      this.set(b, a, bit(bits, i));
    }
  }

  drawCodewords(data: number[]): void {
    let i = 0;

    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) {
        right = 5;
      }

      for (let vertical = 0; vertical < this.size; vertical += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? this.size - 1 - vertical : vertical;

          if (!(this.reserved[y] as boolean[])[x] && i < data.length * 8) {
            (this.modules[y] as boolean[])[x] = bit(
              data[i >>> 3] as number,
              7 - (i & 7),
            );
            i += 1;
          }
        }
      }
    }
  }

  applyMask(mask: number): void {
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        if ((this.reserved[y] as boolean[])[x]) {
          continue;
        }

        if (masked(mask, x, y)) {
          const row = this.modules[y] as boolean[];

          row[x] = !row[x];
        }
      }
    }
  }

  penalty(): number {
    const size = this.size;
    const at = (x: number, y: number) => (this.modules[y] as boolean[])[x];
    let result = 0;

    for (let pass = 0; pass < 2; pass += 1) {
      for (let a = 0; a < size; a += 1) {
        const history = [0, 0, 0, 0, 0, 0, 0];
        let color = false;
        let run = 0;

        for (let b = 0; b < size; b += 1) {
          const dark = pass === 0 ? at(b, a) : at(a, b);

          if (dark === color) {
            run += 1;

            if (run === 5) {
              result += 3;
            } else if (run > 5) {
              result += 1;
            }
          } else {
            addHistory(run, history, size);

            if (!color) {
              result += finderPatterns(history) * 40;
            }

            color = dark as boolean;
            run = 1;
          }
        }

        if (color) {
          addHistory(run, history, size);
          run = 0;
        }

        addHistory(run + size, history, size);
        result += finderPatterns(history) * 40;
      }
    }

    let dark = 0;

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const color = at(x, y);

        if (color) {
          dark += 1;
        }

        if (
          y < size - 1 &&
          x < size - 1 &&
          color === at(x + 1, y) &&
          color === at(x, y + 1) &&
          color === at(x + 1, y + 1)
        ) {
          result += 3;
        }
      }
    }

    const total = size * size;

    return (
      result + (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10
    );
  }
}

function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function addHistory(run: number, history: number[], size: number): void {
  history.pop();
  history.unshift(history[0] === 0 ? run + size : run);
}

function finderPatterns(history: number[]): number {
  const [h0, n, h2, h3, h4, h5, h6] = history as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const core = n > 0 && h2 === n && h3 === n * 3 && h4 === n && h5 === n;

  return (
    (core && h0 >= n * 4 && h6 >= n ? 1 : 0) +
    (core && h6 >= n * 4 && h0 >= n ? 1 : 0)
  );
}

/**
 * The modules of `text` as a QR code, without the quiet zone. `mask` fixes
 * the mask pattern; left out, the one with the lowest penalty is chosen.
 */
export function qrMatrix(text: string, mask?: number): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  let version = 1;

  while (
    4 + (version <= 9 ? 8 : 16) + bytes.length * 8 >
    dataCodewords(version) * 8
  ) {
    version += 1;

    if (version > 40) {
      throw new RangeError("The text is too long for a QR code.");
    }
  }

  const symbol = new QrSymbol(version);

  symbol.drawFunctionPatterns();
  symbol.drawCodewords(withCorrection(codewords(bytes, version), version));

  let chosen = mask ?? 0;

  if (mask === undefined) {
    let lowest = Infinity;

    for (let candidate = 0; candidate < 8; candidate += 1) {
      symbol.applyMask(candidate);
      symbol.drawFormat(candidate);

      const penalty = symbol.penalty();

      if (penalty < lowest) {
        lowest = penalty;
        chosen = candidate;
      }

      symbol.applyMask(candidate);
    }
  }

  symbol.applyMask(chosen);
  symbol.drawFormat(chosen);

  return symbol.modules;
}

/**
 * The QR code as an SVG element's markup, sized by its view box with a
 * four-module quiet zone, dark modules on white: the shape the hosted
 * pages draw, so the kit's `.hp-qr svg` rule sizes it.
 */
export function qrSvg(text: string): string {
  const matrix = qrMatrix(text);
  const size = matrix.length + QUIET_ZONE * 2;
  let path = "";

  matrix.forEach((row, y) => {
    let start = -1;

    for (let x = 0; x <= row.length; x += 1) {
      if (row[x] && start < 0) {
        start = x;
      } else if (!row[x] && start >= 0) {
        path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE + 0.5}h${x - start}`;
        start = -1;
      }
    }
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path fill="#ffffff" d="M0 0h${size}v${size}H0z"/><path stroke="#000000" d="${path}"/></svg>`;
}
