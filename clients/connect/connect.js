// The connect page of the Windows and Android apps. It only shows things: checking the address,
// saving it and opening the server is done by the app (Rust or Kotlin), reached through `call`.
//
//   state   {}        -> { platform, server, failed }  failed: the saved server can't be reached
//   connect {address} -> { ok: true } | { ok: false, error }  error: a key of TEXT.errors
//   scan    {}        -> { address } | {}              Android only
(() => {
  const TEXT = {
    title: 'Connect to your server',
    intro: 'Magpie runs on your own server. Enter its address, or find it in Magpie on another device under Settings → Apps.',
    address: 'Server address',
    addressHint: 'As you would type it in the browser',
    connect: 'Connect',
    connecting: 'Connecting…',
    scan: 'Scan QR code',
    failedTitle: "Can't reach the server",
    failedText: '{server} doesn’t answer. Check that the server is running and that this device is in the same network.',
    retry: 'Try again',
    change: 'Change server',
    errors: {
      invalid: 'This is not a web address. Example: http://192.168.1.5:8085',
      unreachable: "Can't reach this address. Check it, and that this device is in the same network as the server.",
      certificate: "The server's HTTPS certificate isn't trusted on this device.",
      not_magpie: 'Something answers at this address, but it is not Magpie, or a version before 0.6.',
    },
  };

  const $ = (id) => document.getElementById(id);
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = TEXT[el.dataset.text];

  const call = window.__TAURI__
    ? (name, args) => window.__TAURI__.core.invoke(name, args)
    : (() => {
        // Android: messages with an id, answered with the same id.
        const waiting = new Map();
        let next = 1;
        window.magpieConnect.onmessage = (event) => {
          const { id, result } = JSON.parse(event.data);
          waiting.get(id)?.(result);
          waiting.delete(id);
        };
        return (name, args) =>
          new Promise((resolve) => {
            const id = next++;
            waiting.set(id, resolve);
            window.magpieConnect.postMessage(JSON.stringify({ id, name, args: args ?? {} }));
          });
      })();

  let server = null;

  function showError(error) {
    $('error').textContent = error ? (TEXT.errors[error] ?? TEXT.errors.unreachable) : '';
    $('error').hidden = !error;
  }

  function showForm(error) {
    $('failed-card').hidden = true;
    $('form-card').hidden = false;
    showError(error);
  }

  function showFailed() {
    $('failed-text').textContent = TEXT.failedText.replace('{server}', server);
    $('form-card').hidden = true;
    $('failed-card').hidden = false;
  }

  function setBusy(busy) {
    for (const el of document.querySelectorAll('button, input')) el.disabled = busy;
    $('connect').textContent = busy ? TEXT.connecting : TEXT.connect;
    $('retry').textContent = busy ? TEXT.connecting : TEXT.retry;
  }

  async function connect(address) {
    setBusy(true);
    try {
      return await call('connect', { address });
    } catch {
      return { ok: false, error: 'unreachable' };
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    showError(null);
    const result = await connect($('address').value);
    if (!result.ok) {
      showError(result.error);
      $('address').focus();
    }
  }

  $('form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  $('scan').addEventListener('click', async () => {
    const { address } = await call('scan');
    if (!address) return;
    $('address').value = address;
    void submit();
  });
  $('retry').addEventListener('click', async () => {
    const result = await connect(server);
    if (!result.ok && result.error !== 'unreachable') showForm(result.error);
  });
  $('change').addEventListener('click', () => {
    showForm(null);
    $('address').focus();
  });

  void call('state').then((state) => {
    server = state.server;
    $('address').value = server ?? '';
    $('scan').hidden = state.platform !== 'android';
    if (state.failed && server) showFailed();
    else {
      showForm(null);
      // Not on the phone: the keyboard would cover the scan button.
      if (state.platform !== 'android') $('address').focus();
    }
  });
})();
