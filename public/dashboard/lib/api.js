// HTTP access to the management API. One place that knows how the client talks
// to `/__api`, including how failures are turned into errors.

async function request(path, init) {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}

function get(path) {
  return request(path);
}

function put(path, body) {
  return request(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function post(path, body) {
  return request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function del(path) {
  return request(path, { method: 'DELETE' });
}

// The dashboard's whole view of the management API.
export const api = {
  requests: limit => get('/__api/requests?limit=' + limit),
  requestDetail: id => get('/__api/requests/' + encodeURIComponent(id)),
  stats: () => get('/__api/stats'),
  config: () => get('/__api/config'),
  routes: () => get('/__api/routes'),
  saveConfig: body => put('/__api/config', body),
  replay: body => post('/__api/replay', body),
  clearRequests: () => del('/__api/requests'),
};
