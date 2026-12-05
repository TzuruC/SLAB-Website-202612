// 開發用：把錄製頁輸出的 JSON 編成影格檔（格式見 ship-demo-frames.js）
// 用法：node ship-demo-pack-frames.mjs <錄製輸出的 json> <輸出的影格檔>
import { readFileSync, writeFileSync } from 'node:fs';

const [inputPath, outputPath] = process.argv.slice(2);
const data = JSON.parse(readFileSync(inputPath, 'utf8'));
const mergeGap = 2;   // 兩段變動之間相隔不超過這麼多格就併成一段，少一行標記
const output = [`SLABFRAMES 1 ${data.columns} ${data.rows} ${data.frames.length} ${data.framesPerSecond} ${data.cycleSeconds}`];

let previous;
data.frames.forEach((frame, index) => {
  const rows = frame.split('\n');
  if (index === 0) {
    output.push('F', ...rows);
  } else {
    output.push('D');
    rows.forEach((line, row) => {
      let column = 0;
      while (column < line.length) {
        if (line[column] === previous[row][column]) { column++; continue; }
        let end = column + 1;
        let lastChanged = column;
        while (end < line.length && end - lastChanged <= mergeGap) {
          if (line[end] !== previous[row][end]) lastChanged = end;
          end++;
        }
        output.push(`${row},${column},${line.slice(column, lastChanged + 1)}`);
        column = lastChanged + 1;
      }
    });
  }
  previous = rows;
});
writeFileSync(outputPath, output.join('\n') + '\n');
