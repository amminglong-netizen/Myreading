/** Test double for expo-file-system's File/Directory/Paths API, backed by Node's fs. */
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { createHash } from 'node:crypto';

const root = () => (globalThis as any).__FS_ROOT__ as string;

function toPath(part: string | File | Directory): string {
  if (typeof part !== 'string') return part.path;
  return part.startsWith('file://') ? part.slice('file://'.length) : part;
}

function join(parts: (string | File | Directory)[]): string {
  const [first, ...rest] = parts;
  return nodePath.join(toPath(first), ...rest.map((p) => toPath(p)));
}

export class Directory {
  path: string;
  constructor(...parts: (string | File | Directory)[]) {
    this.path = join(parts);
  }
  get uri() {
    return 'file://' + this.path;
  }
  get exists() {
    return fs.existsSync(this.path) && fs.statSync(this.path).isDirectory();
  }
  create() {
    fs.mkdirSync(this.path, { recursive: true });
  }
  delete() {
    fs.rmSync(this.path, { recursive: true, force: true });
  }
}

export class File {
  path: string;
  constructor(...parts: (string | File | Directory)[]) {
    this.path = join(parts);
  }
  get uri() {
    return 'file://' + this.path;
  }
  get exists() {
    return fs.existsSync(this.path) && fs.statSync(this.path).isFile();
  }
  get size() {
    return this.exists ? fs.statSync(this.path).size : 0;
  }
  async copy(dest: File | Directory) {
    const target = dest instanceof Directory ? nodePath.join(dest.path, nodePath.basename(this.path)) : dest.path;
    fs.mkdirSync(nodePath.dirname(target), { recursive: true });
    fs.copyFileSync(this.path, target);
  }
  delete() {
    fs.rmSync(this.path, { force: true });
  }
  create() {
    fs.mkdirSync(nodePath.dirname(this.path), { recursive: true });
    fs.writeFileSync(this.path, '');
  }
  write(content: string | Uint8Array) {
    fs.writeFileSync(this.path, content);
  }
  async text() {
    return fs.readFileSync(this.path, 'utf8');
  }
  async bytes() {
    return new Uint8Array(fs.readFileSync(this.path));
  }
  async digest(alg: string) {
    return createHash(alg.toLowerCase().replace('-', '')).update(fs.readFileSync(this.path)).digest('hex');
  }
  open() {
    const fd = fs.openSync(this.path, 'r');
    let offset = 0;
    return {
      async readBytes(n: number) {
        const buf = Buffer.alloc(n);
        const read = fs.readSync(fd, buf, 0, n, offset);
        offset += read;
        return new Uint8Array(buf.subarray(0, read));
      },
      close() {
        fs.closeSync(fd);
      },
    };
  }
}

export class Paths {
  static get document() {
    return new Directory(nodePath.join(root(), 'documents'));
  }
  static get cache() {
    return new Directory(nodePath.join(root(), 'cache'));
  }
}
