export async function documentPdf(frame: HTMLIFrameElement, paper: string): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const doc = frame.contentDocument;
  if (!doc) throw new Error('Open the document preview first.');
  await doc.fonts.ready;
  const pages = Array.from(doc.querySelectorAll<HTMLElement>('.page'));
  if (!pages.length || pages.length > 12)
    throw new Error('PDF sharing supports documents of up to 12 pages. Save this document as a PDF instead.');
  const resolution = pages.length > 4 ? 1.5 : 2;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: paper.toLowerCase(), compress: true });
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i],
      bounds = page.getBoundingClientRect();
    if (!bounds.width || !bounds.height) throw new Error('The preview is not ready. Try again.');
    // Let the browser lay out the text and tables together. Repainting text with
    // canvas font metrics shifts baselines and clips descriptions at row borders.
    const copy = page.cloneNode(true) as HTMLElement;
    copy.style.margin = '0';
    copy.style.width = `${bounds.width}px`;
    copy.style.height = `${bounds.height}px`;
    copy.querySelectorAll('script').forEach((script) => script.remove());
    const body = doc.body.cloneNode(false) as HTMLElement;
    body.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    body.style.margin = '0';
    body.style.background = '#ffffff';
    doc.querySelectorAll('style').forEach((style) => body.appendChild(style.cloneNode(true)));
    body.appendChild(copy);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width * resolution}" height="${bounds.height * resolution}" viewBox="0 0 ${bounds.width} ${bounds.height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(body)}</foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = doc.createElement('canvas');
    canvas.width = Math.ceil(bounds.width * resolution);
    canvas.height = Math.ceil(bounds.height * resolution);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the PDF. Try again.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (i) pdf.addPage(paper.toLowerCase(), 'portrait');
    const width = pdf.internal.pageSize.getWidth(),
      height = pdf.internal.pageSize.getHeight();
    const receipt = doc.querySelector('h2')?.textContent === 'EMI payment receipt';
    const inset = receipt ? 8 : 6;
    const naturalWidth = (bounds.width * 25.4) / 96,
      naturalHeight = (bounds.height * 25.4) / 96;
    // Preserve the invoice's physical page size and its normal print margins.
    const scale = Math.min(1, (width - 2 * inset) / naturalWidth, (height - 2 * inset) / naturalHeight);
    pdf.addImage(
      canvas.toDataURL('image/png'),
      'PNG',
      inset,
      inset,
      naturalWidth * scale,
      naturalHeight * scale,
      undefined,
      'SLOW',
    );
    canvas.width = 0;
    canvas.height = 0;
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}
