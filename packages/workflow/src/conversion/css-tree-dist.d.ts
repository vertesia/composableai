/**
 * The self-contained build of css-tree, with its syntax data inlined. The package's main entry reads that data
 * from JSON files at run time, which a bundle that inlines css-tree does not carry along.
 */
declare module 'css-tree/dist/csstree.esm' {
    export * from 'css-tree';
}
