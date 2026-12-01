import { Capacitor } from "@capacitor/core";

/**
 * Base64 of a blob via FileReader.
 *
 * The previous version copied the PNG into JS (arrayBuffer), then built a
 * multi-megabyte binary string 32 KB at a time before btoa() — seconds of
 * main-thread work for a full-size card. FileReader encodes in the native
 * layer and returns the data URL in one call.
 */
async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

/**
 * Share a generated PNG through the native share sheet.
 *
 * The Android WebView has no Web Share API (navigator.share is undefined) and
 * ignores anchor/blob downloads, which is why the stats card never left the
 * app. Writing the PNG to the app cache and handing the file URI to the
 * Capacitor share plugin opens Android's own chooser instead.
 *
 * Returns false when this is not native (the caller keeps the web path), and
 * true once the card was shared or the chooser was dismissed by the user.
 */
export async function shareImageNative(
  blob: Blob,
  filename: string,
): Promise<boolean> {
  try {
    if (!Capacitor.isNativePlatform()) return false;
  } catch {
    return false;
  }
  try {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const data = await blobToBase64(blob);
    const saved = await Filesystem.writeFile({
      path: filename,
      data,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title: "My Focus Stats",
      text: "My focus stats on Valuable",
      files: [saved.uri],
      dialogTitle: "Share your stats",
    });
    return true;
  } catch (e) {
    // Cancelling the chooser lands here too; either way the card is already in
    // the app cache and there is nothing else to fall back to on native.
    console.warn("Native share cancelled or failed:", e);
    return true;
  }
}
