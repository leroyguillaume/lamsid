// jsdom's Blob, File and FormData are not the ones Node's fetch reads, and
// Vitest's bridge between them drops a file's bytes (Vitest 5.1, jsdom 31):
// an upload would reach the fake API empty. The tests use Node's own, with
// the Request that takes them as they are. This file runs before any other,
// so that the API client is created with this Request.
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";

const NodeFormData = (await new Response(new URLSearchParams()).formData())
	.constructor as typeof FormData;
const DomFormData = globalThis.FormData;

/** Node's FormData, which React may still build from a submitted form, as browsers do. */
class FormDataFromForm extends NodeFormData {
	constructor(form?: unknown, submitter?: unknown) {
		super();
		if (form === undefined) {
			return;
		}
		// jsdom's FormData takes the form element, which Node's typings omit.
		const DomForm = DomFormData as unknown as new (
			form: unknown,
			submitter: unknown,
		) => Iterable<[string, unknown]>;
		for (const [name, value] of new DomForm(form, submitter)) {
			if (typeof value !== "string") {
				throw new TypeError("a submitted form holds text fields only here");
			}
			this.append(name, value);
		}
	}
}

// Under jsdom, Vitest's Request extends Node's; elsewhere it is Node's.
const parent: unknown = Object.getPrototypeOf(Request);
const NodeRequest = parent === Function.prototype ? Request : parent;

Object.assign(globalThis, {
	Blob: NodeBlob,
	File: NodeFile,
	FormData: DomFormData ? FormDataFromForm : NodeFormData,
	Request: NodeRequest,
});
