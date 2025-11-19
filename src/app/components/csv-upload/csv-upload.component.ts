import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CsvUploadService, CsvData } from '../../services/csv-upload.service';

@Component({
  selector: 'app-csv-upload',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './csv-upload.component.html',
  styleUrl: './csv-upload.component.scss'
})
export class CsvUploadComponent {
  private csvUploadService = inject(CsvUploadService);

  fileName = signal<string | null>(null);
  csvData = signal<CsvData | null>(null);
  error = signal<string | null>(null);
  isLoading = signal(false);
  editingHeaderIndex = signal<number | null>(null);
  editingHeaderValue = signal<string>('');
  draggedHeaderIndex = signal<number | null>(null);
  dragOverIndex = signal<number | null>(null);
  headerIndexMap = signal<number[]>([]);

  constructor() {
    this.csvUploadService.csvData$.subscribe(data => {
      this.csvData.set(data);
      if (data) {
        // Inicializar o mapa de índices na primeira vez
        if (this.headerIndexMap().length === 0) {
          this.headerIndexMap.set(data.headers.map((_, i) => i));
        }
      }
    });

    this.csvUploadService.error$.subscribe(error => {
      this.error.set(error);
    });
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files;

    if (!files || files.length === 0) {
      return;
    }

    const file = files[0];

    // Validar tipo de arquivo
    if (!file.name.endsWith('.csv')) {
      this.error.set('Por favor, selecione um arquivo .csv');
      return;
    }

    this.isLoading.set(true);
    this.fileName.set(file.name);

    // Simular delay para mostrar loading
    setTimeout(() => {
      this.csvUploadService.parseCsvFile(file);
      this.isLoading.set(false);
    }, 500);
  }

  clearFile(): void {
    this.fileName.set(null);
    this.csvData.set(null);
    this.error.set(null);
    this.editingHeaderIndex.set(null);

    // Limpar input
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    if (input) {
      input.value = '';
    }

    this.csvUploadService.clearData();
  }

  startEditingHeader(index: number): void {
    const data = this.csvData();
    if (!data) return;
    
    this.editingHeaderIndex.set(index);
    this.editingHeaderValue.set(data.headers[index]);
  }

  saveHeaderEdit(): void {
    const index = this.editingHeaderIndex();
    const data = this.csvData();
    
    if (index === null || !data) return;

    const newHeaders = [...data.headers];
    newHeaders[index] = this.editingHeaderValue();
    
    this.csvUploadService.updateHeaders(newHeaders);
    this.editingHeaderIndex.set(null);
  }

  cancelHeaderEdit(): void {
    this.editingHeaderIndex.set(null);
    this.editingHeaderValue.set('');
  }

  onDragStart(index: number): void {
    this.draggedHeaderIndex.set(index);
  }

  onDragOver(index: number, event: DragEvent): void {
    event.preventDefault();
    event.dataTransfer!.dropEffect = 'move';
    this.dragOverIndex.set(index);
  }

  onDragLeave(): void {
    this.dragOverIndex.set(null);
  }

  onDrop(index: number, event: DragEvent): void {
    event.preventDefault();
    this.dragOverIndex.set(null);
    
    const draggedIndex = this.draggedHeaderIndex();
    if (draggedIndex === null || draggedIndex === index) {
      return;
    }

    // Atualizar apenas o mapa de índices (não os headers nem os dados)
    const newMap = [...this.headerIndexMap()];
    const draggedMapValue = newMap[draggedIndex];
    
    // Remover do índice original
    newMap.splice(draggedIndex, 1);
    // Inserir no novo índice
    newMap.splice(index, 0, draggedMapValue);
    
    this.headerIndexMap.set(newMap);
    this.draggedHeaderIndex.set(null);
  }

  onDragEnd(): void {
    this.draggedHeaderIndex.set(null);
    this.dragOverIndex.set(null);
  }

  downloadCsvAsJson(): void {
    if (!this.csvData()) {
      return;
    }

    const jsonData = JSON.stringify(this.csvData(), null, 2);
    const blob = new Blob([jsonData], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.fileName()?.replace('.csv', '')}.json`;
    a.click();
    window.URL.revokeObjectURL(url);
  }

  downloadXlsx(): void {
    if (!this.csvData()) return;
    const base = this.fileName() ? this.fileName()!.replace(/\.csv$/i, '') : 'data';
    const filename = `${base}.xlsx`;
    this.csvUploadService.exportToXlsx(filename);
  }

  downloadCsv(): void {
    if (!this.csvData()) return;
    const base = this.fileName() ? this.fileName()!.replace(/\.csv$/i, '') : 'data';
    const filename = `${base}_beauty.csv`;
    this.csvUploadService.exportToCsv(filename);
  }

  get visibleRows(): Record<string, string>[] {
    const data = this.csvData();
    return data?.rows || [];
  }

  getDisplayValue(row: Record<string, string>, headerIndex: number): string {
    const data = this.csvData();
    if (!data) return '';
    
    // Pegar o header na posição headerIndex da ordem atual
    const header = data.headers[headerIndex];
    return row[header] || '';
  }

  get totalRows(): number {
    return this.csvData()?.rows.length || 0;
  }
}
