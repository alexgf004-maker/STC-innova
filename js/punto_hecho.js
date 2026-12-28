/**
 * js/punto_hecho.js
 * Cómo se ve lo ya realizado en los mapas: verde lleno con palomita blanca.
 * El color solo no bastaba: el turquesa de Pareja 1 y el verde se confunden,
 * sobre todo al sol o en satélite.
 */
export const HECHA = '#16a34a';

let Clase = null;
/** Como L.circleMarker (se dibuja en el mismo lienzo) pero con la palomita encima. */
export function puntoHecho(latlng, opciones) {
  Clase = Clase || L.CircleMarker.extend({
    _updatePath() {
      L.CircleMarker.prototype._updatePath.call(this);
      const rn = this._renderer, ctx = rn && rn._ctx;
      if (!ctx || !rn._drawing || this._empty()) return;
      const p = this._point, r = this._radius * .92;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (this._map?._bearing) ctx.rotate(-this._map._bearing);   // derecha aunque el mapa esté girado
      ctx.globalAlpha = this.options.fillOpacity;
      ctx.beginPath();
      ctx.moveTo(-r * .46, r * .04); ctx.lineTo(-r * .12, r * .38); ctx.lineTo(r * .48, -r * .32);
      ctx.lineWidth = Math.max(1.6, r * .28); ctx.lineCap = ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff'; ctx.setLineDash([]);
      ctx.stroke();
      ctx.restore();
    },
  });
  return new Clase(latlng, opciones);
}
