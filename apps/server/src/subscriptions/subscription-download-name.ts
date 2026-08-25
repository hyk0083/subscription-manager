const fallbackName = "subscription";

export const subscriptionDownloadName = (name: string): string => {
  const clean = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001F]+\s*/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120) || fallbackName;
  const filename = `${clean}.yaml`;
  const ascii = /^[\x20-\x7E]+$/.test(filename);
  return ascii
    ? `inline; filename="${filename}"`
    : `inline; filename="${fallbackName}.yaml"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};
