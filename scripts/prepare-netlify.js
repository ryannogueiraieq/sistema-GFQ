const fs = require("fs");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..");
const publicDir = path.join(projectRoot, "public");
const publicFiles = ["index.html", "app.js", "styles.css"];

fs.mkdirSync(publicDir, { recursive: true });

for (const file of publicFiles) {
  fs.copyFileSync(
    path.join(projectRoot, file),
    path.join(publicDir, file)
  );
}

console.log("Arquivos publicos preparados para o Netlify.");
