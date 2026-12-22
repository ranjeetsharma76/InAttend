import {APIProvider,APILoadingStatus,AdvancedMarker,Map as GoogleMap,Pin,useApiLoadingStatus,useMap,useMapsLibrary} from '@vis.gl/react-google-maps';
import {AlertTriangle,CheckCircle2,Crosshair,Expand,MapPin,Navigation,Save,ShieldCheck} from 'lucide-react';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../api';
import {notifyToast} from './Toast';
import {Dialog} from './ui';

export type GeoCoords={latitude:number;longitude:number;accuracyM?:number;capturedAt?:number};

export type SiteGeoInfo={
  id?:string;
  code?:string;
  name:string;
  time_zone:string;
  latitude?:number|null;
  longitude?:number|null;
  geofence_radius_m?:number|null;
  require_geofence?:number;
  require_selfie?:number;
  address?:string|null;
  city?:string|null;
};

const MAPS_API_KEY=(import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string|undefined)||'';
const MAPS_ATTRIBUTION_IDS=['gmp_mcp_codeassist_v1_aistudio'];

export function haversineMeters(lat1:number,lon1:number,lat2:number,lon2:number){
  const toRad=(deg:number)=>(deg*Math.PI)/180;
  const R=6371000;
  const dLat=toRad(lat2-lat1);
  const dLon=toRad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return Math.round(2*R*Math.atan2(Math.sqrt(a),Math.sqrt(1-a)));
}

function zoomForRadius(radiusM:number){
  if(radiusM<=120)return 17;
  if(radiusM<=350)return 16;
  if(radiusM<=900)return 15;
  if(radiusM<=2200)return 14;
  return 13;
}

/**
 * Imperative google.maps.Circle managed strictly via useRef + primitive deps
 * so geofence boundary updates cleanly without React state/effect loops.
 */
function GeofenceCircle({
  lat,
  lng,
  radius,
  strokeColor,
  fillColor,
  fillOpacity
}:{
  lat:number;
  lng:number;
  radius:number;
  strokeColor:string;
  fillColor:string;
  fillOpacity:number;
}){
  const map=useMap();
  const mapsLib=useMapsLibrary('maps');
  const circleRef=useRef<google.maps.Circle|null>(null);

  useEffect(()=>{
    if(!map||!mapsLib)return;
    const circle=new mapsLib.Circle({
      map,
      center:{lat,lng},
      radius:Math.max(25,radius),
      strokeColor,
      strokeOpacity:0.88,
      strokeWeight:2,
      fillColor,
      fillOpacity,
      clickable:false,
    });
    circleRef.current=circle;
    return()=>{
      circle.setMap(null);
      circleRef.current=null;
    };
  },[map,mapsLib,lat,lng,radius,strokeColor,fillColor,fillOpacity]);

  return null;
}

function MapViewportSync({lat,lng,zoom}:{lat:number;lng:number;zoom:number}){
  const map=useMap();
  useEffect(()=>{
    if(!map)return;
    map.panTo({lat,lng});
    map.setZoom(zoom);
  },[map,lat,lng,zoom]);
  return null;
}

function MapsLoadGuard({children}:{children:React.ReactNode}){
  const status=useApiLoadingStatus();
  if(status===APILoadingStatus.FAILED||status===APILoadingStatus.AUTH_FAILURE){
    return (
      <div className="geo-map-fallback">
        <AlertTriangle size={15}/>
        <span>Map preview unavailable — check network or API access. Geofence distance checks continue working via GPS.</span>
      </div>
    );
  }
  return <>{children}</>;
}

function GeofenceMapCanvas({
  height,
  siteCenter,
  userCoords,
  radiusM,
  validationOn,
  inside,
  interactivePin,
  onPickCenter,
}:{
  height:number;
  siteCenter:{lat:number;lng:number}|null;
  userCoords:GeoCoords|null;
  radiusM:number;
  validationOn:boolean;
  inside:boolean|null;
  interactivePin?:boolean;
  onPickCenter?:(lat:number,lng:number)=>void;
}){
  const fallbackCenter=siteCenter||(userCoords?{lat:userCoords.latitude,lng:userCoords.longitude}:null);

  if(!MAPS_API_KEY){
    return (
      <div className="geo-map-fallback" style={{height}}>
        <MapPin size={14}/>
        <span>Google Maps key not configured.</span>
      </div>
    );
  }

  if(!fallbackCenter){
    return (
      <div className="geo-map-fallback" style={{height}}>
        <Crosshair size={14}/>
        <span>Tap Locate to preview GPS &amp; boundary.</span>
      </div>
    );
  }

  const circleStroke=!validationOn?'#64748b':inside===false?'#dc2626':'#059669';
  const circleFill=!validationOn?'#94a3b8':inside===false?'#ef4444':'#10b981';
  const zoom=zoomForRadius(radiusM);

  return (
    <div className="geo-map-shell" style={{height}}>
      <APIProvider apiKey={MAPS_API_KEY} language="en" region="IN">
        <MapsLoadGuard>
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={MAPS_ATTRIBUTION_IDS}
            defaultCenter={fallbackCenter}
            defaultZoom={zoom}
            gestureHandling="cooperative"
            disableDefaultUI={!interactivePin}
            zoomControl={Boolean(interactivePin)}
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            style={{width:'100%',height:'100%'}}
            onClick={interactivePin&&onPickCenter?(ev)=>{
              const ll=ev.detail?.latLng;
              if(ll&&typeof ll.lat==='number'&&typeof ll.lng==='number'){
                onPickCenter(Number(ll.lat.toFixed(6)),Number(ll.lng.toFixed(6)));
              }
            }:undefined}
          >
            <MapViewportSync lat={fallbackCenter.lat} lng={fallbackCenter.lng} zoom={zoom}/>
            {siteCenter&&<>
              <GeofenceCircle
                lat={siteCenter.lat}
                lng={siteCenter.lng}
                radius={radiusM}
                strokeColor={circleStroke}
                fillColor={circleFill}
                fillOpacity={validationOn?0.18:0.1}
              />
              <AdvancedMarker position={siteCenter} title="Site geofence center">
                <Pin background="#0f766e" borderColor="#115e59" glyphColor="#ffffff" scale={0.85}/>
              </AdvancedMarker>
            </>}
            {userCoords&&(
              <AdvancedMarker position={{lat:userCoords.latitude,lng:userCoords.longitude}} title="Your current GPS position">
                <div
                  className={`geo-user-dot${inside===false&&validationOn?' is-out':inside===true?' is-in':''}`}
                  aria-label="Current location"
                />
              </AdvancedMarker>
            )}
          </GoogleMap>
        </MapsLoadGuard>
      </APIProvider>
    </div>
  );
}

export function SiteGeofenceCard({
  site,
  shiftLabel,
  workMode,
  validateGeofence,
  onToggleValidate,
  userCoords,
  locating,
  geoError,
  onLocate,
  canEditSite,
  onSiteUpdated,
  compact=false,
  mapHeight,
}:{
  site:SiteGeoInfo|null|undefined;
  shiftLabel?:string|null;
  workMode?:'Site'|'WFH'|'Duty';
  validateGeofence:boolean;
  onToggleValidate:(next:boolean)=>void;
  userCoords:GeoCoords|null;
  locating:boolean;
  geoError:string;
  onLocate:()=>void;
  canEditSite?:boolean;
  onSiteUpdated?:()=>void;
  compact?:boolean;
  mapHeight?:number;
}){
  const [expanded,setExpanded]=useState(false);
  const [draftLat,setDraftLat]=useState<string>('');
  const [draftLng,setDraftLng]=useState<string>('');
  const [draftRadius,setDraftRadius]=useState<string>('');
  const [draftRequire,setDraftRequire]=useState<boolean>(false);
  const [saving,setSaving]=useState(false);

  const hasSavedGeo=Boolean(
    site&&
    site.latitude!==null&&site.latitude!==undefined&&
    site.longitude!==null&&site.longitude!==undefined
  );
  const radiusM=Number(site?.geofence_radius_m)||250;
  const hasConfiguredGeo=hasSavedGeo&&Number(site?.geofence_radius_m)>0;
  const siteEnforced=Boolean(site&&Number(site.require_geofence)===1);
  const siteCenter=hasSavedGeo
    ? {lat:Number(site!.latitude),lng:Number(site!.longitude)}
    : null;

  const distanceM=siteCenter&&userCoords
    ? haversineMeters(userCoords.latitude,userCoords.longitude,siteCenter.lat,siteCenter.lng)
    : null;
  const inside=distanceM!==null?distanceM<=radiusM:null;
  const appliesNow=!workMode||workMode==='Site';

  const openModal=useCallback(()=>{
    setDraftLat(hasSavedGeo?String(site!.latitude):userCoords?String(Number(userCoords.latitude.toFixed(6))):'');
    setDraftLng(hasSavedGeo?String(site!.longitude):userCoords?String(Number(userCoords.longitude.toFixed(6))):'');
    setDraftRadius(String(radiusM));
    setDraftRequire(siteEnforced);
    setExpanded(true);
  },[hasSavedGeo,site,userCoords,radiusM,siteEnforced]);

  async function saveSiteGeofence(){
    if(!site?.id)return;
    const lat=Number(draftLat),lng=Number(draftLng),rad=Number(draftRadius);
    if(!draftLat.trim()||!draftLng.trim()||!Number.isFinite(lat)||lat<-90||lat>90||!Number.isFinite(lng)||lng<-180||lng>180){
      notifyToast('Click on the map or tap Locate me to set valid site coordinates first.','warn');
      return;
    }
    if(!Number.isFinite(rad)||rad<25||rad>50000){
      notifyToast('Geofence radius must be between 25 and 50,000 meters.','warn');
      return;
    }
    setSaving(true);
    try{
      await api(`/org/sites/${site.id}`,{
        method:'PATCH',
        body:JSON.stringify({
          latitude:lat,
          longitude:lng,
          geofenceRadiusM:Math.round(rad),
          requireGeofence:draftRequire,
        }),
      });
      notifyToast(`Updated geofence (${Math.round(rad)} m) for ${site.name}.`,'ok');
      onSiteUpdated?.();
      setExpanded(false);
    }catch(e){
      notifyToast((e as Error).message||'Could not update site geofence.','bad');
    }finally{
      setSaving(false);
    }
  }

  const parsedDraftCenter=Number.isFinite(Number(draftLat))&&draftLat!==''&&Number.isFinite(Number(draftLng))&&draftLng!==''
    ? {lat:Number(draftLat),lng:Number(draftLng)}
    : siteCenter;
  const parsedDraftRadius=Math.max(25,Number(draftRadius)||radiusM);

  const statusText=!appliesNow
    ? `${workMode==='WFH'?'WFH':'On-duty'} · Site geofence paused`
    : !hasConfiguredGeo
      ? 'Site geofence not configured'
    : !validateGeofence
      ? `Validation off · ${radiusM} m site radius`
      : !siteCenter
        ? (userCoords?'GPS locked · Site coordinates not pinned yet':'Tap Locate me to verify GPS')
        : distanceM===null
          ? (locating?'Checking GPS distance…':'Tap Locate me to verify radius')
          : inside
            ? `${distanceM} m from site · Inside ${radiusM} m`
            : `${distanceM} m away · Outside ${radiusM} m`;

  const statusTone=!appliesNow||!validateGeofence
    ? 'neutral'
    : inside===true
      ? 'ok'
      : inside===false
        ? 'bad'
        : 'info';

  return (
    <>
      <section className={`geo-card${compact?' is-compact':''}`} aria-label="Site geofence and shift preview">
        <div className="geo-card-head">
          <div className="geo-card-title">
            <h3>{site?.name||'Assigned Site'}</h3>
            <p className="geo-meta">
              <span>{hasConfiguredGeo?`${radiusM} m radius`:'Geofence not configured'}</span>
              {shiftLabel&&<>
                <span aria-hidden="true">·</span>
                <span>{shiftLabel}</span>
              </>}
              {siteEnforced&&<>
                <span aria-hidden="true">·</span>
                <span>Site enforced</span>
              </>}
            </p>
          </div>
          <label className="geo-toggle" title={siteEnforced?'Site policy strictly enforces geofence validation for Office/Site punches':'Toggle GPS geofence radius validation before punching'}>
            <span className="geo-toggle-label">Geofence</span>
            <button
              type="button"
              role="switch"
              aria-checked={siteEnforced||validateGeofence}
              aria-label="Toggle geofence radius validation"
              disabled={siteEnforced&&!canEditSite}
              className={`geo-switch${siteEnforced||validateGeofence?' is-on':''}`}
              onClick={()=>{
                if(siteEnforced&&canEditSite){
                  openModal();
                  return;
                }
                if(!siteEnforced)onToggleValidate(!validateGeofence);
              }}
            >
              <span className="geo-switch-knob"/>
            </button>
          </label>
        </div>

        <GeofenceMapCanvas
          height={mapHeight??(compact?124:64)}
          siteCenter={siteCenter}
          userCoords={userCoords}
          radiusM={radiusM}
          validationOn={siteEnforced||validateGeofence}
          inside={inside}
        />

        <div className="geo-card-foot">
          <span className={`geo-readout is-${statusTone}`}>
            {statusTone==='ok'?<CheckCircle2 size={13}/>:statusTone==='bad'?<AlertTriangle size={13}/>:<ShieldCheck size={13}/>}
            <span>{geoError||statusText}</span>
          </span>
          <div className="geo-actions">
            <button type="button" className="geo-btn" onClick={onLocate} disabled={locating} title="Refresh live GPS coordinates">
              <Navigation size={12}/>{locating?'Locating…':'Locate'}
            </button>
            <button type="button" className="geo-btn" onClick={openModal} title="Expand interactive geofence map">
              <Expand size={12}/>Map
            </button>
          </div>
        </div>
      </section>

      <Dialog
        open={expanded}
        onClose={()=>setExpanded(false)}
        title={`${site?.name||'Site'} · Geofence map preview`}
        sub={canEditSite?'Click anywhere on the map to adjust the site pin, tune the radius, or toggle strict geofence enforcement.':'Live site boundary preview and your current GPS distance.'}
        wide
      >
        <div className="stack" style={{gap:12}}>
          <GeofenceMapCanvas
            height={340}
            siteCenter={parsedDraftCenter}
            userCoords={userCoords}
            radiusM={parsedDraftRadius}
            validationOn={canEditSite?draftRequire:(siteEnforced||validateGeofence)}
            inside={parsedDraftCenter&&userCoords?haversineMeters(userCoords.latitude,userCoords.longitude,parsedDraftCenter.lat,parsedDraftCenter.lng)<=parsedDraftRadius:null}
            interactivePin={Boolean(canEditSite)}
            onPickCenter={(lat,lng)=>{setDraftLat(String(lat));setDraftLng(String(lng));}}
          />

          <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:10}}>
            <div className="geo-meta" style={{fontSize:12}}>
              <span>Radius: <strong className="mono">{parsedDraftRadius} m</strong></span>
              <span aria-hidden="true">·</span>
              <span>
                {parsedDraftCenter
                  ? `Site pin: ${parsedDraftCenter.lat.toFixed(5)}, ${parsedDraftCenter.lng.toFixed(5)}`
                  : 'Site pin not set yet'}
              </span>
              {userCoords&&parsedDraftCenter&&<>
                <span aria-hidden="true">·</span>
                <span>Distance: <strong className="mono">{haversineMeters(userCoords.latitude,userCoords.longitude,parsedDraftCenter.lat,parsedDraftCenter.lng)} m</strong></span>
              </>}
            </div>
            <div style={{display:'flex',gap:8}}>
              <button type="button" className="button sm" onClick={onLocate} disabled={locating}>
                <Navigation size={13}/>{locating?'Locating…':'Refresh my GPS'}
              </button>
              {canEditSite&&userCoords&&(
                <button
                  type="button"
                  className="button sm"
                  onClick={()=>{
                    setDraftLat(String(Number(userCoords.latitude.toFixed(6))));
                    setDraftLng(String(Number(userCoords.longitude.toFixed(6))));
                  }}
                >
                  <Crosshair size={13}/>Pin to my GPS
                </button>
              )}
            </div>
          </div>

          {canEditSite&&site?.id&&(
            <div className="geo-admin-bar">
              <label>
                Latitude
                <input value={draftLat} onChange={e=>setDraftLat(e.target.value)} placeholder="e.g. 12.971600"/>
              </label>
              <label>
                Longitude
                <input value={draftLng} onChange={e=>setDraftLng(e.target.value)} placeholder="e.g. 77.594600"/>
              </label>
              <label>
                Radius (m)
                <input type="number" min={25} max={50000} value={draftRadius} onChange={e=>setDraftRadius(e.target.value)}/>
              </label>
              <label className="geo-admin-check">
                <input type="checkbox" checked={draftRequire} onChange={e=>setDraftRequire(e.target.checked)}/>
                <span>Enforce geofence on Site punches</span>
              </label>
              <button type="button" className="button primary sm" disabled={saving} onClick={()=>void saveSiteGeofence()}>
                <Save size={13}/>{saving?'Saving…':'Save site geofence'}
              </button>
            </div>
          )}
        </div>
      </Dialog>
    </>
  );
}
