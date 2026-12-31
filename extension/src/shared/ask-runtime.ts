// filepath: extension/src/shared/ask-runtime.ts
/** Send a message inside the extension and wait for the answer. Rejects when nobody answers. */
export function askRuntime(message: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (answer: unknown) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(answer);
    });
  });
}
