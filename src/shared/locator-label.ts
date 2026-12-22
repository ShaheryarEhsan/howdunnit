/** Turn a stored corpus locator into the label shown with a citation. */
export function locatorLabelOf(locator: string): string {
  const slideNotes = /^slide:(\d+):notes$/i.exec(locator);
  if (slideNotes) return `Slide ${slideNotes[1]} (speaker notes)`;
  const slide = /^slide:(\d+)$/i.exec(locator);
  if (slide) return `Slide ${slide[1]}`;
  const page = /^page:(\d+)$/i.exec(locator);
  if (page) return `p. ${page[1]}`;
  const sheet = /^sheet:([^:]+):(\d+)-(\d+)$/i.exec(locator);
  if (sheet) return `Sheet ${sheet[1]}, rows ${sheet[2]}-${sheet[3]}`;
  const sec = /^sec:(.+)$/i.exec(locator);
  if (sec) return `§${sec[1]}`;
  const bib = /^bib:(.+)$/i.exec(locator);
  if (bib) return bib[1];
  return locator;
}
