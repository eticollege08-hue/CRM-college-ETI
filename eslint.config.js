import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

export default tseslint.config(
    {
        ignores: ["dist/**", "node_modules/**", "coverage/**", ".npm-cache/**"],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ["**/*.ts"],
        rules: {
            "@typescript-eslint/no-explicit-any": "error",
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/no-unused-vars": [
                "error",
                { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
            ],
        },
    },
    {
        files: ["src/public/js/**/*.js"],
        languageOptions: {
            globals: {
                CustomEvent: "readonly",
                CSS: "readonly",
                Element: "readonly",
                document: "readonly",
                fetch: "readonly",
                FormData: "readonly",
                HTMLButtonElement: "readonly",
                HTMLDialogElement: "readonly",
                HTMLFormElement: "readonly",
                HTMLInputElement: "readonly",
                HTMLSelectElement: "readonly",
                HTMLTextAreaElement: "readonly",
                HTMLElement: "readonly",
                Image: "readonly",
                Request: "readonly",
                URL: "readonly",
                URLSearchParams: "readonly",
                window: "readonly",
            },
        },
    },
    prettier,
);
