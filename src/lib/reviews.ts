/**
 * Links out to review sites. BookTrust (the UK children's reading charity)
 * reviews children's books; its site search, limited to books, takes the
 * query in `q`. It has no public API, so we only link to the results.
 */
export function bookTrustUrl(title: string): string | null {
	// The bare title finds the book; a subtitle or series note often hides it.
	const q = title.split(/\s[:(\[]|[:(\[]/)[0].trim();
	if (!q) return null;
	return `https://www.booktrust.org.uk/search/?q=${encodeURIComponent(q)}&isBook=true`;
}
