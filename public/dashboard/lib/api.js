// HTTP access to the management API. One place that knows how the client talks
// to `/__api`, including how failures are turned into errors.

async function request(path, init) {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}

export function apiGet(path) {
  return request(path);
}

export function apiPut(path, body) {
  return request(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiPost(path, body) {
  return request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiDelete(path) {
  return request(path, { method: 'DELETE' });
}

export const api = {
  requests: limit => apiGet('/__api/requests?limit=' + limit),
  requestDetail: id => apiGet('/__api/requests/' + encodeURIComponent(id)),
  stats: () => apiGet('/__api/stats'),
  config: () => apiGet('/__api/config'),
  routes: () => apiGet('/__api/routes'),
  saveConfig: body => apiPut('/__api/config', body),
  replay: body => apiPost('/__api/replay', body),
  clearRequests: () => apiDelete('/__api/requests'),
};
