document.getElementById('retry').addEventListener('click', async () => {
  const button = document.getElementById('retry');
  button.disabled = true;
  try { await window.maharDevices.retryApp(); }
  finally { button.disabled = false; }
});
