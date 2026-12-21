// What Book Auto Clean charges. Prices are in cents and only ever come from here, never from the browser.
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

const builderPrices = () => ({
    essential: num(process.env.BUILDER_PRICE_ESSENTIAL_CENTS, 2000),
    pro: num(process.env.BUILDER_PRICE_PRO_CENTS, 2700),
    luxury: num(process.env.BUILDER_PRICE_LUXURY_CENTS, 3000)
});
const listingCents = () => num(process.env.LISTING_PRICE_CENTS, 300);
const priceFor = template => builderPrices()[template] || builderPrices().essential;

module.exports = { builderPrices, listingCents, priceFor };
