export default [
  {
    ignores: ["node_modules/**"]
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script"
    },
    rules: {
      complexity: ["error", { max: 8 }],
      "max-depth": ["error", 3],
      "max-nested-callbacks": ["error", 3],
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
      "no-undef": "error",
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error"
    }
  },
  {
    files: ["lib/**/*.js"],
    languageOptions: {
      globals: {
        module: "readonly",
        require: "readonly",
        globalThis: "readonly",
        self: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        fetch: "readonly",
        console: "readonly",
        GhDepGraphUrl: "readonly",
        GhDepGraphApi: "readonly",
        GhDepGraphBuilder: "readonly",
        GhDepGraphLayout: "readonly"
      }
    }
  },
  {
    files: ["background.js"],
    languageOptions: {
      globals: {
        chrome: "readonly",
        importScripts: "readonly",
        fetch: "readonly",
        URL: "readonly",
        globalThis: "readonly",
        GhDepGraphUrl: "readonly",
        GhDepGraphApi: "readonly",
        GhDepGraphBuilder: "readonly"
      }
    }
  },
  {
    files: ["content.js"],
    languageOptions: {
      globals: {
        chrome: "readonly",
        window: "readonly",
        document: "readonly",
        location: "readonly",
        MutationObserver: "readonly",
        requestAnimationFrame: "readonly",
        GhDepGraphUrl: "readonly",
        GhDepGraphLayout: "readonly"
      }
    }
  },
  {
    files: ["popup.js"],
    languageOptions: {
      globals: {
        chrome: "readonly",
        document: "readonly"
      }
    }
  },
  {
    files: ["tests/**/*.test.js"],
    languageOptions: {
      globals: {
        require: "readonly",
        module: "readonly",
        process: "readonly",
        console: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        Response: "readonly",
        Headers: "readonly"
      }
    },
    rules: {
      "max-nested-callbacks": ["error", 4]
    }
  }
];
