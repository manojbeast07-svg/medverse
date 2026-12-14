// Handing the viewer a file. On claude.ai the page asks the host's downloads capability, which
// shows the viewer a confirmation; anywhere else (this backend, a static host) it is an ordinary
// browser download.

interface Downloads {
  save(request: { filename: string; data: Blob }): Promise<{ status: "saved" | "delivered" }>;
}

declare global {
  interface Window {
    claude?: { use(name: "downloads"): Promise<Downloads | null> };
  }
}

let host: Promise<Downloads | null> | null = null;

function downloads(): Promise<Downloads | null> {
  host ??= window.claude!.use("downloads").catch(() => null);
  return host;
}

/** Whether this view can hand the viewer a file at all; hide the save buttons when not. */
export async function canSave(): Promise<boolean> {
  return !window.claude || Boolean(await downloads());
}

/** Offer a file; resolves whether it went to the viewer (they may decline on claude.ai). */
export async function saveFile(filename: string, data: Blob): Promise<boolean> {
  if (window.claude) {
    const saver = await downloads();
    if (!saver) return false;
    try {
      await saver.save({ filename, data });
      return true;
    } catch {
      return false; // declined, or not possible here
    }
  }
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
