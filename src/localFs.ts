export type LocalNode = {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number;
  mime: string;
  /** Browser File when available */
  file?: File;
  children?: Map<string, LocalNode>;
};

export type LocalSelection = {
  path: string;
  node: LocalNode;
};

function ensureDir(root: Map<string, LocalNode>, dirPath: string): LocalNode {
  if (!dirPath) {
    return {
      name: "",
      path: "",
      type: "dir",
      size: 0,
      mime: "",
      children: root,
    };
  }
  const parts = dirPath.split("/").filter(Boolean);
  let map = root;
  let acc = "";
  let node: LocalNode | undefined;
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    node = map.get(part);
    if (!node) {
      node = {
        name: part,
        path: acc,
        type: "dir",
        size: 0,
        mime: "",
        children: new Map(),
      };
      map.set(part, node);
    }
    if (node.type !== "dir" || !node.children) {
      throw new Error("Geçersiz ağaç");
    }
    map = node.children;
  }
  return node!;
}

export function emptyRoot(): LocalNode {
  return {
    name: "Kök",
    path: "",
    type: "dir",
    size: 0,
    mime: "",
    children: new Map(),
  };
}

export function addFileToTree(
  root: LocalNode,
  relativePath: string,
  file: File,
): void {
  const parts = relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  if (!parts.length) return;
  const fileName = parts.pop()!;
  const dirPath = parts.join("/");
  const dirNode = dirPath
    ? ensureDir(root.children!, dirPath)
    : root;
  if (!dirNode.children) dirNode.children = new Map();
  const filePath = dirPath ? `${dirPath}/${fileName}` : fileName;
  dirNode.children.set(fileName, {
    name: fileName,
    path: filePath,
    type: "file",
    size: file.size,
    mime: file.type || "application/octet-stream",
    file,
  });
}

export function listDir(root: LocalNode, dirPath: string): LocalNode[] {
  let node = root;
  if (dirPath) {
    const parts = dirPath.split("/").filter(Boolean);
    for (const part of parts) {
      const next = node.children?.get(part);
      if (!next || next.type !== "dir") return [];
      node = next;
    }
  }
  if (!node.children) return [];
  return [...node.children.values()].sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, "tr");
  });
}

/** Collect all files under selected nodes (files + recursive dirs). */
export function collectFiles(
  root: LocalNode,
  selectedPaths: Set<string>,
): { path: string; file: File; mime: string; size: number }[] {
  const out: { path: string; file: File; mime: string; size: number }[] = [];

  function walkNode(node: LocalNode, force: boolean): void {
    const selected = force || selectedPaths.has(node.path);
    if (node.type === "file" && node.file && selected) {
      out.push({
        path: node.path,
        file: node.file,
        mime: node.mime,
        size: node.size,
      });
      return;
    }
    if (node.type === "dir" && node.children) {
      for (const child of node.children.values()) {
        walkNode(child, selected);
      }
    }
  }

  if (selectedPaths.has("") || selectedPaths.size === 0) {
    // nothing
  }
  for (const path of selectedPaths) {
    if (path === "") {
      walkNode(root, true);
      continue;
    }
    const parts = path.split("/").filter(Boolean);
    let node = root;
    let ok = true;
    for (const part of parts) {
      const next = node.children?.get(part);
      if (!next) {
        ok = false;
        break;
      }
      node = next;
    }
    if (ok) walkNode(node, true);
  }

  // dedupe by path
  const map = new Map<string, (typeof out)[0]>();
  for (const item of out) map.set(item.path, item);
  return [...map.values()];
}

export async function loadFromFileList(fileList: FileList | File[]): Promise<LocalNode> {
  const root = emptyRoot();
  const files = [...fileList];
  for (const file of files) {
    const rel =
      // webkitRelativePath for directory input
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    addFileToTree(root, rel, file);
  }
  return root;
}

async function walkDirectory(
  dirHandle: FileSystemDirectoryHandle,
  prefix: string,
  root: LocalNode,
): Promise<void> {
  const entries = (
    dirHandle as FileSystemDirectoryHandle & {
      entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    }
  ).entries();
  for await (const [name, child] of entries) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (child.kind === "file") {
      const file = await (child as FileSystemFileHandle).getFile();
      addFileToTree(root, rel, file);
    } else if (child.kind === "directory") {
      await walkDirectory(child as FileSystemDirectoryHandle, rel, root);
    }
  }
}

/** Pick a directory (Chrome/Edge) and build local tree from its contents. */
export async function pickDirectoryTree(): Promise<LocalNode | null> {
  const w = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (!w.showDirectoryPicker) return null;
  const dir = await w.showDirectoryPicker();
  const root = emptyRoot();
  root.name = dir.name;
  await walkDirectory(dir, "", root);
  return root;
}

export async function pickFilesTree(): Promise<LocalNode | null> {
  const w = window as Window & {
    showOpenFilePicker?: (opts: {
      multiple: boolean;
    }) => Promise<FileSystemFileHandle[]>;
  };
  if (!w.showOpenFilePicker) return null;
  const handles = await w.showOpenFilePicker({ multiple: true });
  const root = emptyRoot();
  for (const h of handles) {
    const file = await h.getFile();
    addFileToTree(root, file.name, file);
  }
  return root;
}

export function totalSize(nodes: { size: number }[]): number {
  return nodes.reduce((a, b) => a + b.size, 0);
}
