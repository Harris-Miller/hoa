/**
 * Target of the shadcn CLI `utils` alias (`#ui/hoa/cn` in components.json). shadcn's own `cn` package does the work;
 * this shim only gives the alias a real file. Vendored components import `cn` from the package directly. ADR 0018.
 */
export { cn } from 'cn';
