export default [
  {
    ignores: ["node_modules/**", "dist/**", "coverage/**", "test-results/**"]
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script"
    },
    rules: {
      complexity: ["error", { max: 6 }],
      "max-depth": ["error", 2],
      "max-nested-callbacks": ["error", 2],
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
        GhDepGraphGraphql: "readonly",
        GhDepGraphBuilder: "readonly",
        GhDepGraphCache: "readonly",
        GhDepGraphLayout: "readonly",
        GhDepGraphInteraction: "readonly"
      }
    }
  },
  {
    files: ["background.js"],
    rules: {
      complexity: ["error", { max: 4 }],
      "max-depth": ["error", 1],
      "max-nested-callbacks": ["error", 1]
    },
    languageOptions: {
      globals: {
        chrome: "readonly",
        importScripts: "readonly",
        fetch: "readonly",
        URL: "readonly",
        globalThis: "readonly",
        GhDepGraphUrl: "readonly",
        GhDepGraphApi: "readonly",
        GhDepGraphGraphql: "readonly",
        GhDepGraphBuilder: "readonly",
        GhDepGraphCache: "readonly"
      }
    }
  },
  {
    files: ["lib/graph-cache.js"],
    rules: {
      complexity: ["error", { max: 4 }],
      "max-depth": ["error", 1],
      "max-nested-callbacks": ["error", 1]
    }
  },
  {
    files: ["lib/github-api.js", "lib/github-graphql.js", "lib/graph-builder.js"],
    rules: {
      complexity: ["error", { max: 5 }]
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
        GhDepGraphLayout: "readonly",
        GhDepGraphInteraction: "readonly"
      }
    }
  },
  {
    files: ["popup.js"],
    rules: {
      complexity: ["error", { max: 5 }],
      "max-depth": ["error", 1],
      "max-nested-callbacks": ["error", 1]
    },
    languageOptions: {
      globals: {
        chrome: "readonly",
        document: "readonly"
      }
    }
  },
  {
    files: ["scripts/**/*.js"],
    rules: {
      complexity: ["error", { max: 5 }],
      "max-nested-callbacks": ["error", 1]
    },
    languageOptions: {
      globals: {
        require: "readonly",
        module: "readonly",
        exports: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        Uint32Array: "readonly"
      }
    }
  },
  {
    files: ["tests/**/*.js"],
    languageOptions: {
      globals: {
        require: "readonly",
        module: "readonly",
        __dirname: "readonly",
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        Response: "readonly",
        Headers: "readonly"
      }
    }
  },
  {
    files: ["tests/e2e/**/*.js"],
    rules: {
      complexity: ["error", { max: 3 }],
      "max-depth": ["error", 1]
    },
    languageOptions: {
      globals: {
        document: "readonly",
        window: "readonly",
        history: "readonly",
        CustomEvent: "readonly",
        chrome: "readonly",
        getComputedStyle: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly"
      }
    }
  },
  {
    files: ["tests/e2e/helpers/**/*.js"],
    rules: {
      complexity: ["error", { max: 3 }],
      "max-depth": ["error", 1],
      "max-nested-callbacks": ["error", 1]
    }
  },
  {
    files: ["tests/e2e/*.e2e.test.js"],
    rules: {
      complexity: ["error", { max: 2 }],
      "max-depth": ["error", 1]
    }
  }
];
