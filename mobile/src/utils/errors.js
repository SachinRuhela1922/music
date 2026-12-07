// Map server validation details ({field, message}) to a { field: message } object.
export function fieldErrors(err) {
  return Object.fromEntries((err?.details || []).map((d) => [d.field, d.message]));
}
