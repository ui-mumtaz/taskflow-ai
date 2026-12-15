import { Pipe, PipeTransform } from '@angular/core';
import { marked } from 'marked';

/**
 * Markdown → an HTML string, for [innerHTML] (Lesson 1.3).
 * Pure pipe: Angular only runs it again when the text changes, so old chat messages are parsed once.
 * Safe because [innerHTML] goes through Angular's sanitizer: scripts and on* handlers are removed.
 * Never wrap AI output in bypassSecurityTrustHtml: the model repeats whatever text it was given.
 */
@Pipe({ name: 'markdown' })
export class MarkdownPipe implements PipeTransform {
  transform(text: string | null | undefined): string {
    return marked.parse(text ?? '', { async: false });
  }
}
