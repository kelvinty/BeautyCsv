import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import * as XLSX from 'xlsx';

export interface CsvData {
  headers: string[];
  rows: Record<string, string>[];
}

@Injectable({
  providedIn: 'root'
})
export class CsvUploadService {
  private csvDataSubject = new BehaviorSubject<CsvData | null>(null);
  csvData$ = this.csvDataSubject.asObservable();

  private errorSubject = new BehaviorSubject<string | null>(null);
  error$ = this.errorSubject.asObservable();

  constructor() {}

  parseCsvFile(file: File): void {
    try {
      const reader = new FileReader();

      reader.onload = (event) => {
        try {
          const content = event.target?.result as string;
          const csvData = this.parseCsvContent(content);
          this.csvDataSubject.next(csvData);
          this.errorSubject.next(null);
        } catch (error) {
          this.errorSubject.next('Erro ao processar o arquivo CSV');
          this.csvDataSubject.next(null);
        }
      };

      reader.onerror = () => {
        this.errorSubject.next('Erro ao ler o arquivo');
        this.csvDataSubject.next(null);
      };

      reader.readAsText(file);
    } catch (error) {
      this.errorSubject.next('Erro ao fazer o upload do arquivo');
      this.csvDataSubject.next(null);
    }
  }

  private parseCsvContent(content: string): CsvData {
    // Normalize: normaliza quebras de linha e remove caracteres bizarros
    let raw = content.replace(/\r/g, "");
    raw = raw.replace(/\uFFFD/g, " ").replace(/\xA0/g, " ");

    const originalLines = raw.split('\n');
    const delimiter = ';';

    // Função que divide uma linha CSV respeitando aspas
    const splitCSV = (line: string): string[] => {
      const cols: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          // olhar para aspas escapadas "" -> trata como caractere
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
            continue;
          }
          inQuotes = !inQuotes;
          cur += ch;
          continue;
        }
        if (ch === delimiter && !inQuotes) {
          cols.push(cur.trim());
          cur = '';
          continue;
        }
        cur += ch;
      }
      cols.push(cur.trim());
      return cols;
    };

    // Heurística: identificar linhas de "registro" que iniciam com um ID numérico
    const isLikelyRecordLineRaw = (line: string): boolean => {
      if (!line || !line.trim()) return false;
      const l = line.trimLeft();
      if (/^\d+\s*(;|")/.test(l)) return true;
      const tok = splitCSV(line)[0];
      if (/^\d+$/.test(tok)) return true;
      return false;
    };

    // Encontra o índice da primeira linha de registro
    let firstRecordLineIdx = -1;
    for (let i = 0; i < originalLines.length; i++) {
      if (isLikelyRecordLineRaw(originalLines[i])) {
        firstRecordLineIdx = i;
        break;
      }
    }

    // Se não encontrou, fallback: tenta detectar pelo maior número de tokens em linhas
    if (firstRecordLineIdx === -1) {
      let maxTokens = 0, maxIdx = -1;
      for (let i = 0; i < originalLines.length; i++) {
        const t = splitCSV(originalLines[i]).length;
        if (t > maxTokens) {
          maxTokens = t; 
          maxIdx = i;
        }
      }
      firstRecordLineIdx = maxIdx === -1 ? 0 : maxIdx;
    }

    // Cabeçalho: todas as linhas anteriores a firstRecordLineIdx
    const headerLines: string[] = [];
    for (let i = 0; i < firstRecordLineIdx; i++) {
      if (originalLines[i].trim() === "") continue;
      headerLines.push(originalLines[i].trim());
    }

    // Bloco de dados: a partir de firstRecordLineIdx até o fim
    const dataRawLines = originalLines.slice(firstRecordLineIdx);

    // **IMPORTANTE: Reconstruir registros quando linhas foram quebradas**
    // Cada token é processado individualmente; registros são agrupados por ID numérico
    let tokens: string[] = [];
    for (let ln of dataRawLines) {
      if (!ln || !ln.trim()) continue;
      const t = splitCSV(ln);
      if (t.length === 1 && t[0] === "") continue;
      tokens.push(...t);
    }

    // Agrupar tokens em registros usando heurística de "ID numérico" como início
    const rows: string[][] = [];
    let curRow: string[] = [];
    
    const flushCurRowIfValid = () => {
      if (curRow.length > 0) {
        rows.push(curRow.slice());
        curRow = [];
      }
    };

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      // Trim aspas externas
      const tclean = tok.replace(/^"(.*)"$/s, "$1").trim();

      // Se token parecer um ID numérico e curRow já tem dados, provavelmente este token inicia um novo registro
      if (/^\d+$/.test(tclean)) {
        if (curRow.length === 0) {
          curRow.push(tok);
          continue;
        } else {
          // Inicia novo registro: flush e comece com esse token
          flushCurRowIfValid();
          curRow.push(tok);
          continue;
        }
      }

      // Caso contrário, adiciona ao registro atual
      curRow.push(tok);
    }

    // Flush final
    flushCurRowIfValid();

    // Detectar número modal de colunas entre as linhas resultantes (para normalizar)
    let modalCols = 0;
    const colCounts: Record<number, number> = {};
    for (let r of rows) {
      const c = r.length;
      colCounts[c] = (colCounts[c] || 0) + 1;
      if (!colCounts[modalCols] || colCounts[c] > colCounts[modalCols]) {
        modalCols = c;
      }
    }
    
    // Se modalCols for 0 (sem rows), tenta usar header tokens
    if (modalCols === 0) {
      if (headerLines.length > 0) {
        const headerCols = splitCSV(headerLines[headerLines.length - 1]);
        modalCols = headerCols.length > 0 ? headerCols.length : 1;
      } else {
        modalCols = 1;
      }
    }

    // Normalizar: garantir que todas as linhas de dados tenham modalCols colunas
    const normalizedRows = rows.map(r => {
      const copy = r.slice(0, modalCols);
      while (copy.length < modalCols) copy.push("");
      return copy;
    });

    // Determinar headers: procurar pela linha que tem mais colunas ou contém separadores
    let headers: string[] = [];
    
    if (headerLines.length > 0) {
      // Procurar a melhor linha de header (a que tem mais separadores ou mais tokens)
      let bestHeaderLine = '';
      let maxHeaderTokens = 0;
      
      for (const hl of headerLines) {
        const hTokens = splitCSV(hl);
        // Prefere linhas com separadores e múltiplos tokens
        if (hTokens.length > maxHeaderTokens && hTokens.length > 1) {
          maxHeaderTokens = hTokens.length;
          bestHeaderLine = hl;
        } else if (hTokens.length > 1 && !bestHeaderLine) {
          // Fallback: primeira linha com múltiplos tokens
          bestHeaderLine = hl;
        }
      }
      
      // Se não encontrou linha com múltiplos tokens, use a última
      if (!bestHeaderLine && headerLines.length > 0) {
        bestHeaderLine = headerLines[headerLines.length - 1];
      }
      
      if (bestHeaderLine) {
        if (bestHeaderLine.indexOf(delimiter) >= 0) {
          headers = splitCSV(bestHeaderLine)
            .map(h => h.replace(/^"(.*)"$/s, "$1")) // Remove aspas
            .filter(h => h.trim() !== ''); // Remove vazios
        } else if (bestHeaderLine.trim() !== '') {
          headers = [bestHeaderLine.trim()];
        }
      }
    }

    // Normalizar header length a modalCols
    if (headers.length < modalCols) {
      const missing = modalCols - headers.length;
      for (let i = 0; i < missing; i++) {
        headers.push(`col_${headers.length + 1}`);
      }
    } else if (headers.length > modalCols) {
      headers = headers.slice(0, modalCols);
    }

    // Se ainda não houver headers, gera genéricos
    if (headers.length === 0) {
      for (let i = 0; i < modalCols; i++) {
        headers.push(`col_${i + 1}`);
      }
    }

    // Map normalizedRows para objetos usando headers
    const mappedRows: Record<string, string>[] = normalizedRows.map(r => {
      const obj: Record<string, string> = {};
      for (let i = 0; i < headers.length; i++) {
        const cellValue = r[i] || '';
        // Remove aspas externas se presentes
        obj[headers[i]] = cellValue.replace(/^"(.*)"$/s, "$1");
      }
      return obj;
    });

    return { headers, rows: mappedRows };
  }

  clearData(): void {
    this.csvDataSubject.next(null);
    this.errorSubject.next(null);
  }

  updateHeaders(newHeaders: string[]): void {
    const data = this.csvDataSubject.getValue();
    if (!data) return;

    // Criar novo objeto de dados com headers atualizados
    const updatedData: CsvData = {
      headers: newHeaders,
      rows: data.rows.map(row => {
        const newRow: Record<string, string> = {};
        for (let i = 0; i < newHeaders.length; i++) {
          const oldHeader = data.headers[i];
          newRow[newHeaders[i]] = row[oldHeader] || '';
        }
        return newRow;
      })
    };

    this.csvDataSubject.next(updatedData);
  }

  setCsvData(data: CsvData): void {
    this.csvDataSubject.next(data);
  }

  exportToXlsx(fileName?: string): void {
    const data = this.csvDataSubject.getValue();
    if (!data) return;

    const ws = XLSX.utils.json_to_sheet(data.rows, { header: data.headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

    const name = fileName || 'data.xlsx';
    try {
      XLSX.writeFile(wb, name);
    } catch (e) {
      // fallback: create blob and trigger download
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      window.URL.revokeObjectURL(url);
    }
  }

  exportToCsv(fileName?: string): void {
    const data = this.csvDataSubject.getValue();
    if (!data) return;

    // Build CSV lines: headers first, then rows
    const csvLines: string[] = [];
    
    // Add header row
    const headerLine = data.headers
      .map(h => {
        // Quote fields that contain semicolons, quotes, or newlines
        if (h.includes(';') || h.includes('"') || h.includes('\n')) {
          return '"' + h.replace(/"/g, '""') + '"';
        }
        return h;
      })
      .join(';');
    csvLines.push(headerLine);

    // Add data rows
    for (const row of data.rows) {
      const rowLine = data.headers
        .map(header => {
          const value = row[header] || '';
          // Handle "" (empty quoted cells) specially
          if (value === '""') return '""';
          // Quote fields that contain semicolons, quotes, or newlines
          if (value.includes(';') || value.includes('"') || value.includes('\n')) {
            return '"' + value.replace(/"/g, '""') + '"';
          }
          return value;
        })
        .join(';');
      csvLines.push(rowLine);
    }

    // Create blob and download
    const csvContent = csvLines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'data.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  }
}

