import { Component, HostListener, input, output } from '@angular/core';

@Component({
  selector: 'app-modal',
  standalone: true,
  template: `
    <div class="modal-backdrop" (click)="closed.emit()">
      <div class="modal" [class.wide]="wide()" (click)="$event.stopPropagation()">
        <div class="modal-head">
          <h2>{{ title() }}</h2>
          <button type="button" class="close-x" (click)="closed.emit()" aria-label="Закрыть">×</button>
        </div>
        <div class="modal-body"><ng-content></ng-content></div>
        <div class="modal-foot"><ng-content select="[modal-foot]"></ng-content></div>
      </div>
    </div>
  `
})
export class ModalComponent {
  readonly title = input('');
  readonly wide = input(false);
  readonly closed = output<void>();

  @HostListener('document:keydown.escape')
  onEscape() { this.closed.emit(); }
}
