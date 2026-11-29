export async function saveDownload(blob: Blob, name: string): Promise<void> {
  const native = (window as any).ShopSuiteAndroid;
  if (native?.saveFile) {
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Could not prepare export'));
      reader.readAsDataURL(blob);
    });
    native.saveFile(encoded, name, (blob.type || 'application/octet-stream').split(';')[0]);
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
