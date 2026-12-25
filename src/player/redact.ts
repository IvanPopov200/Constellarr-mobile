// Players name the address they failed to open, and stream addresses carry the access token.
export const redact = (message: string) => message.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, 'the stream')
