import { loader } from '@monaco-editor/react';

let configured = false;

/**
 * Configure @monaco-editor/react to load Monaco from same-origin `/monaco/vs`
 * served directly from the installed `monaco-editor` package by the NSAFEE server.
 *
 * Loading Monaco same-origin avoids cross-origin CDN `<script>` tags without CORS
 * headers (which browsers mask as opaque "Script error." in window.onerror) and
 * ensures reliable offline/iframe loading.
 */
export function ensureLocalMonacoConfigured() {
  if (configured || typeof window === 'undefined') return;
  configured = true;

  const vsPath = `${window.location.origin}/monaco/vs`;

  loader.config({
    paths: {
      vs: vsPath
    }
  });
}

ensureLocalMonacoConfigured();
