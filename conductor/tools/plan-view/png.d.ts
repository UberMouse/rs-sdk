// Bun's bundler serves an imported image as a file and gives the module its URL.
declare module '*.png' {
    const url: string;
    export default url;
}
