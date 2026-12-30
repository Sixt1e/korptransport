import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../environments/environment';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-docs',
  standalone: true,
  imports: [RouterLink, IconComponent],
  templateUrl: './docs.component.html',
  styleUrl: './docs.component.css'
})
export class DocsComponent {
  readonly swagger = `${environment.hubBase}/swagger`;
}
