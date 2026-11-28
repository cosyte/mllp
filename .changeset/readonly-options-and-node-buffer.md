---
"@cosyte/mllp": patch
---

The properties of `ServerOptions`, `StarterServerOptions`, `ConnectionOptions`, `FrameReaderOptions`, and `EncoderOptions` are now `readonly` in the type declarations, and the optional last parameter of `encodeFrame`, `Connection.close`, `MllpServer.close`, `MllpClient.connect`, `MllpClient.send`, and `MllpClient.close` is named `options` and defaults to `{}`; calls behave as before.

The source now imports `Buffer` from `node:buffer` everywhere it uses it, instead of reading the global, so the declarations name it the same way.

What a caller must change: TypeScript code that assigns to a property of one of those options objects after creating it must build the object with every property in place instead, for example with a spread.
