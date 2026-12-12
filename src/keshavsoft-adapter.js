// Invoke the KeshavSoft-generated Hono router internally. It is not mounted
// directly on the public API, so callers cannot bypass our validation.
export function createCrudAdapter(router) {
  async function request(path, method = 'GET', body) {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await router.request(path, options);
    if (response.status === 404 && method === 'GET' && path !== '/') return null;
    if (!response.ok) throw new Error(`Generated CRUD returned HTTP ${response.status}`);
    return response.json();
  }
  return {
    list: () => request('/'),
    read: (id) => request(`/${encodeURIComponent(id)}`),
    create: (record) => request('/', 'POST', record),
    update: (id, changes) => request(`/${encodeURIComponent(id)}`, 'PUT', changes)
  };
}
