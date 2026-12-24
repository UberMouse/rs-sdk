// Asking the viewer's server.

export async function getJson<T>(url: string): Promise<T> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
}
export const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
