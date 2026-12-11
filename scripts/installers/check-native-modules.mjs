import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";

const ARCH_NAMES = ["ia32", "x64", "armv7l", "arm64", "universal"];
const ELF_MAGIC = 0x7f454c46;
const ELF_MACHINE_OFFSET = 18;
const ELF_MACHINES = { 62: "x64", 183: "arm64" };
const MACHO_64_MAGIC = 0xfeedfacf;
const MACHO_FAT_MAGIC = 0xcafebabe;
const MACHO_FAT_HEADER_BYTES = 8;
const MACHO_FAT_ARCH_BYTES = 20;
const MACHO_CPU_TYPES = { 16777223: "x64", 16777228: "arm64" };
const PE_MAGIC = 0x4d5a;
const PE_HEADER_OFFSET = 0x3c;
const PE_MACHINE_AFTER_SIGNATURE = 4;
const PE_MACHINES = { 34404: "x64", 43620: "arm64", 332: "ia32" };
const NATIVE_EXTENSION = ".node";

function machoFatArchs(header) {
  const count = header.readUInt32BE(4);
  return Array.from({ length: count }, (_, index) =>
    header.readUInt32BE(MACHO_FAT_HEADER_BYTES + index * MACHO_FAT_ARCH_BYTES),
  );
}

function peMachine(header) {
  const signature = header.readUInt32LE(PE_HEADER_OFFSET);
  return header.readUInt16LE(signature + PE_MACHINE_AFTER_SIGNATURE);
}

export function binaryTargets(header) {
  if (header.readUInt32BE(0) === ELF_MAGIC) {
    return [`linux-${ELF_MACHINES[header.readUInt16LE(ELF_MACHINE_OFFSET)]}`];
  }
  if (header.readUInt32LE(0) === MACHO_64_MAGIC) {
    return [`darwin-${MACHO_CPU_TYPES[header.readUInt32LE(4)]}`];
  }
  if (header.readUInt32BE(0) === MACHO_FAT_MAGIC) {
    return machoFatArchs(header).map((cpuType) => `darwin-${MACHO_CPU_TYPES[cpuType]}`);
  }
  if (header.readUInt16BE(0) === PE_MAGIC) {
    return [`win32-${PE_MACHINES[peMachine(header)]}`];
  }
  return [];
}

function packageOf(path) {
  const parts = path.split(sep);
  const index = parts.lastIndexOf("node_modules");
  if (index < 0) return path;
  const name = parts[index + 1];
  return name.startsWith("@") ? `${name}/${parts[index + 2]}` : name;
}

export function packagesMissing(target, binaries) {
  const targetsByPackage = new Map();
  for (const { path, targets } of binaries) {
    const name = packageOf(path);
    targetsByPackage.set(name, [...(targetsByPackage.get(name) ?? []), ...targets]);
  }
  return [...targetsByPackage]
    .filter(([, targets]) => !targets.includes(target))
    .map(([name, targets]) => `${name} has binaries for ${targets.join(", ") || "nothing known"}`);
}

async function nativeBinaries(directory) {
  const entries = await readdir(directory, { recursive: true });
  const paths = entries.filter((entry) => entry.endsWith(NATIVE_EXTENSION));
  return Promise.all(
    paths.map(async (path) => ({
      path,
      targets: binaryTargets(await readFile(join(directory, path))),
    })),
  );
}

export default async function checkNativeModules(context) {
  const target = `${context.electronPlatformName}-${ARCH_NAMES[context.arch]}`;
  const missing = packagesMissing(target, await nativeBinaries(context.appOutDir));
  if (missing.length === 0) return;
  throw new Error(
    [
      `The ${target} package cannot load its native modules:`,
      ...missing.map((line) => `  ${line}`),
      "Native modules must be compiled on the target system: build this package on its own system (the installers workflow does).",
    ].join("\n"),
  );
}
