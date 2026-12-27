export const subscriptionBase = () => {
  const domain = process.env.SUBSCRIPTION_DOMAIN?.trim();
  if (domain) {
    if (/^https?:\/\//i.test(domain)) return domain.replace(/\/+$/, "");
    const scheme = process.env.SUBSCRIPTION_SCHEME || "https";
    return `${scheme}://${domain.replace(/^\/+|\/+$/g, "")}`;
  }
  return (
    process.env.APP_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/+$/, "");
};
