export const publicCategory = product => product.category || product.sourceCategory;

export function filterMenuProducts(products, {search, category, availability, visibility}) {
  const needle = search.trim().toLocaleLowerCase('es-AR');
  return products.filter(product =>
    product.name.toLocaleLowerCase('es-AR').includes(needle) &&
    (!category || publicCategory(product) === category) &&
    (!availability || product.availability === availability) &&
    (!visibility || product.visible === (visibility === 'visible'))
  );
}

export function publicationDisplay(state) {
  const published = state.config.published;
  const issue = state.lastError || state.locked;
  return {
    label: published
      ? state.pending ? 'Publicación pendiente de confirmar' : 'Carta publicada'
      : state.pending && state.publishedRevision > 0 ? 'Despublicada en la configuración' : 'Carta despublicada',
    sync: issue ? 'Reintentar sincronización' : 'Actualizar publicación',
    publish: state.publishedRevision > 0 ? 'Reanudar publicación' : 'Publicar carta',
  };
}

export function draftPreview(preview, identity) {
  return {...preview, restaurant:{...preview.restaurant, ...identity}};
}
