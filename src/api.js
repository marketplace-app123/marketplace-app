import axios from 'axios';

const store = axios.create({
  baseURL: 'https://marketplace.eventiefiere.com/wp-json/wc/store/v1',
  timeout: 15000,
});

export async function fetchRootCategories() {
  const { data } = await store.get('/products/categories', { params: { per_page: 100 } });
  return data.filter(category => category.parent === 0);
}

export async function fetchSubcategories(parent) {
  const { data } = await store.get('/products/categories', { params: { per_page: 100 } });
  return data.filter(category => category.parent === Number(parent));
}

function legacyProduct(product) {
  const { price, currency_minor_unit } = product.prices;
  return { ...product, price: String(Number(price) / 10 ** currency_minor_unit) };
}

export async function fetchProductsByCategory(category) {
  const { data } = await store.get('/products', { params: { category, per_page: 20 } });
  return data.map(legacyProduct);
}

export async function fetchProduct(id) {
  const { data } = await store.get('/products/' + encodeURIComponent(id));
  return legacyProduct(data);
}
