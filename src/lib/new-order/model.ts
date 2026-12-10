import { LOCALE } from "@/lib/format/money";

const ONE_DECIMAL = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });

/** A file's size the way a person says it: "2.4 MB", "820 KB", "12 bytes". */
export function fileSize(bytes: number): string {
  const kilobytes = Math.round(bytes / 1024);
  // 1,048,000 bytes rounds to 1,024 KB: that reads as 1 MB.
  if (bytes >= 1024 * 1024 || kilobytes >= 1024) return `${ONE_DECIMAL.format(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${kilobytes.toLocaleString(LOCALE)} KB`;
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}
